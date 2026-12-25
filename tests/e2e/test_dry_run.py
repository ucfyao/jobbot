"""End to end on real postings, dry run only: nothing is ever sent.

Uses your config (config/, or JOBBOT_CONFIG_DIR), a fresh data folder, your claude/codex subscription
and a real browser. Give it postings, one per route you want to check:

    JOBBOT_E2E_URLS="https://job-boards.greenhouse.io/... https://jobs.lever.co/..." \\
        uv run pytest -m live tests/e2e -s

Each posting goes add -> enrich -> score -> draft -> ready (with its cover letter) -> apply --dry-run.
A drafted posting that the gate would drop is still taken on, since this checks the plumbing, not
the fit. LinkedIn Easy Apply needs `jobbot login linkedin` first (the session is read from your
data folder's profiles, set JOBBOT_E2E_PROFILES to it).
"""

from __future__ import annotations

import asyncio
import os
import shutil
from pathlib import Path

import pytest
from typer.testing import CliRunner

from jobbot import paths
from jobbot.apply.base import Filled
from jobbot.cli import app
from jobbot.db import repo
from jobbot.db.connect import connect
from jobbot.domain.models import Actor, Status
from jobbot.facts.profile import load_material
from jobbot.settings import load_settings

pytestmark = pytest.mark.live

URLS = os.environ.get("JOBBOT_E2E_URLS", "").split()


@pytest.fixture
def data(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    config = Path(os.environ.get("JOBBOT_CONFIG_DIR") or paths.PROJECT_ROOT / "config")
    if not (config / "profile.yaml").is_file():
        pytest.skip(f"no profile.yaml in {config}: run `jobbot init` and fill in your config")
    if not URLS:
        pytest.skip("set JOBBOT_E2E_URLS to the postings to try")
    monkeypatch.setenv("JOBBOT_CONFIG_DIR", str(config))
    monkeypatch.setenv("JOBBOT_DATA_DIR", str(tmp_path / "data"))
    if profiles := os.environ.get("JOBBOT_E2E_PROFILES"):
        shutil.copytree(profiles, tmp_path / "data" / "profiles")
    return tmp_path / "data"


def cli(*args: str) -> str:
    result = CliRunner().invoke(app, list(args))
    assert result.exit_code == 0, f"jobbot {' '.join(args)}:\n{result.output}"
    return result.output


def test_real_postings_reach_the_send_button(data: Path) -> None:
    for url in URLS:
        print(cli("add", url))
    print(cli("run", "read_postings", "score_jobs", "tailor_cvs"))

    settings = load_settings()
    conn = connect(settings.data.db)
    for app_row in repo.list_applications(conn, [Status.GATED_OUT]):
        repo.transition(conn, app_row.id, Status.SCORED, actor=Actor.HUMAN, note="e2e: checked anyway")
    conn.close()
    print(cli("draft"))

    conn = connect(settings.data.db)
    drafted = [a.id for a in repo.list_applications(conn, [Status.DRAFTED])]
    conn.close()
    assert drafted, "nothing was drafted: see the output above"
    print(cli("review", *[f"--ready={app_id}" for app_id in drafted]))

    async def never(filled: Filled) -> bool:
        raise AssertionError(f"a dry run asked to send {filled.summary}")

    async def later(question: str) -> str:
        print(f"  (left for later) {question}")
        return "later"

    from jobbot.apply.session import apply_ready

    conn = connect(settings.data.db)
    report = asyncio.run(
        apply_ready(settings, conn, load_material(), approve=never, manual=later, dry_run=True, warn=print)  # type: ignore[arg-type]
    )
    print("\n".join(report.lines))
    for app_id in drafted:
        statuses = [event.to_status for event in repo.events_for(conn, app_id)]
        runs = repo.apply_runs_for(conn, app_id)
        print(
            f"  {app_id}: {' -> '.join(statuses)} | "
            + ", ".join(f"{r.applier}: {r.result} {r.reason}" for r in runs)
        )
        assert Status.SUBMITTED not in statuses
    conn.close()
    assert report.submitted == 0
    assert report.failed == 0, "an applier crashed: see the lines above"
