"""After a run: a brief of what waits for the person, sent where settings.notify says (design §6.4, §6.7).

The brief is a Markdown file, always written (`notify.brief_path`, by default data/brief.md; point it at
a notes folder such as Obsidian to read it there). Two more channels are optional: a macOS notification,
and any command, which gets the brief on stdin (`curl -d @- ntfy.sh/<topic>`, a mail or chat script), so
a new channel needs no code here. A channel that fails is logged and never fails the run.

The run itself is kept too (data/last_run.json), so the dashboard can show the brief again later with
what waits counted at that moment: the file is as of the run, the page is current.
"""

from __future__ import annotations

import json
import logging
import shlex
import sqlite3
import subprocess
import sys
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from jobbot.db import repo
from jobbot.domain.models import Status
from jobbot.pipeline.track import FollowUp
from jobbot.settings import Settings

log = logging.getLogger(__name__)

# What waits, and where to act on it: with the CLI (the brief file and its channels) or in the dashboard.
WAITING = (
    (Status.DRAFTED, "to review", "jobbot review", "Applications → To review"),
    (Status.READY, "ready to apply", "jobbot apply", "Run → Apply to ready applications"),
    (Status.NEEDS_MANUAL, "need you", "listed below", "listed below"),
    (Status.BLOCKED, "blocked", "captcha, sign-in or a broken page", "captcha, sign-in or a broken page"),
)
Where = Literal["cli", "dashboard"]


@dataclass
class Run:
    """What the last run (stages or apply) said, kept to show its brief again."""

    at: datetime
    lines: list[str]
    follow_ups: list[FollowUp] = field(default_factory=list)
    stopped: str = ""


def brief_path(settings: Settings) -> Path:
    return (settings.notify.brief_path or settings.data.root / "brief.md").expanduser()


def _last_note(conn: sqlite3.Connection, app_id: int) -> str:
    events = repo.events_for(conn, app_id)
    return events[-1].note if events else ""


def brief(
    conn: sqlite3.Connection,
    settings: Settings,
    lines: Sequence[str] = (),
    follow_ups: Sequence[FollowUp] = (),
    stopped: str = "",
    now: datetime | None = None,
    *,
    ran_at: datetime | None = None,
    where: Where = "cli",
) -> tuple[str, str]:
    """The brief in Markdown, and a one-line summary of it. What waits is counted `now`; with `ran_at`
    the run it reports on was earlier, and the title says when."""
    now = now or datetime.now(UTC)
    counts = repo.count_by_status(conn)
    title = (
        f"last run {ran_at.astimezone():%Y-%m-%d %H:%M}" if ran_at else f"{now.astimezone():%Y-%m-%d %H:%M}"
    )
    out = [f"# jobbot — {title}", ""]
    if lines:
        out += ["## This run", *[f"- {line}" for line in lines], ""]
    if stopped:
        out += [f"**Stopped early:** {stopped}", ""]
    out += ["## Waiting for you"]
    short = []
    for status, label, cli_hint, page_hint in WAITING:
        hint = page_hint if where == "dashboard" else cli_hint
        if counts.get(status):
            out.append(f"- {counts[status]} {label} ({hint})")
            short.append(f"{counts[status]} {label}")
    if not short:
        out.append("- nothing")
    manual = repo.list_applications(conn, [Status.NEEDS_MANUAL, Status.BLOCKED], limit=50)
    if manual:
        out += ["", "## Needs you"]
        for app in manual:
            job = repo.get_job(conn, app.job_id)
            if job:
                note = _last_note(conn, app.id)
                link = job.apply_url or job.url
                out.append(f"- {app.id} {job.company} — {job.title}: {note or app.status} {link}".rstrip())
    if follow_ups:
        out += ["", "## Follow up (no answer yet)"]
        out += [
            f"- {item.application_id} {item.company} — {item.title}: sent {item.days} days ago"
            for item in follow_ups
        ]
        short.append(f"{len(follow_ups)} to follow up")
    used = repo.calls_by_stage(conn, now.astimezone().date().isoformat())  # the quota's day is local
    if used:
        caps = settings.quota.daily_calls
        out += ["", "## Model calls today"]
        for stage, (calls, hit) in sorted(used.items()):
            out.append(
                f"- {stage}: {calls}/{caps.get(stage, '-')}" + (" (subscription limit hit)" if hit else "")
            )
    summary = ", ".join(short) or "nothing waiting"
    if stopped:
        summary = f"stopped early; {summary}"
    return "\n".join(out) + "\n", summary


def _run_path(settings: Settings) -> Path:
    return settings.data.root / "last_run.json"


def last_run(settings: Settings) -> Run | None:
    try:
        data = json.loads(_run_path(settings).read_text(encoding="utf-8"))
        return Run(
            at=datetime.fromisoformat(data["at"]),
            lines=list(data["lines"]),
            follow_ups=[FollowUp(**item) for item in data.get("follow_ups", [])],
            stopped=data.get("stopped", ""),
        )
    except (OSError, ValueError, KeyError, TypeError):
        return None


def report_run(
    conn: sqlite3.Connection,
    settings: Settings,
    lines: Sequence[str],
    follow_ups: Sequence[FollowUp] = (),
    stopped: str = "",
    now: datetime | None = None,
) -> tuple[str, list[str]]:
    """After a run or an apply: keep the run, write the brief and send it. (summary, channel problems)"""
    run = Run(now or datetime.now(UTC), list(lines), list(follow_ups), stopped)
    problems: list[str] = []
    try:
        path = _run_path(settings)
        path.parent.mkdir(parents=True, exist_ok=True)
        data = {**asdict(run), "at": run.at.isoformat()}
        path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    except OSError as error:
        problems.append(f"last run {_run_path(settings)}: {error}")
    text, summary = brief(conn, settings, run.lines, run.follow_ups, run.stopped, run.at)
    return summary, problems + send(settings, text, summary)


def send(settings: Settings, text: str, summary: str) -> list[str]:
    """Write the brief and send it to the configured channels; return what went wrong, if anything."""
    cfg = settings.notify
    problems: list[str] = []
    path = brief_path(settings)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    except OSError as error:
        problems.append(f"brief {path}: {error}")
    if cfg.macos and sys.platform == "darwin":
        script = f'display notification {_applescript(summary)} with title "jobbot"'
        problems += _run(["osascript", "-e", script], "", "macOS notification")
    if cfg.command:
        problems += _run(shlex.split(cfg.command), text, "notify command")
    for problem in problems:
        log.warning(problem)
    return problems


def _applescript(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _run(command: list[str], stdin: str, what: str) -> list[str]:
    try:
        done = subprocess.run(command, input=stdin, text=True, capture_output=True, timeout=60, check=False)
    except (OSError, subprocess.TimeoutExpired) as error:
        return [f"{what}: {error}"]
    return [f"{what} exited {done.returncode}: {done.stderr.strip()[:200]}"] if done.returncode else []
