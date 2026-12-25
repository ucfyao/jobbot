from __future__ import annotations

import asyncio
import shutil
import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from jobbot.db.connect import connect
from jobbot.domain.models import Platform, RawJob

FIXTURE_CONFIG = Path(__file__).resolve().parent / "fixtures" / "config"


@pytest.fixture(autouse=True)
def data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """No test touches the data folder of the person running it."""
    folder = tmp_path / "data"
    monkeypatch.setenv("JOBBOT_DATA_DIR", str(folder))
    return folder


@pytest.fixture
def conn() -> Iterator[sqlite3.Connection]:
    db = connect(":memory:")
    yield db
    db.close()


@pytest.fixture
def raw_job() -> RawJob:
    return RawJob(
        source="linkedin",
        source_id="4481444527",
        platform=Platform.LINKEDIN,
        url="https://www.linkedin.com/jobs/view/4481444527/",
        title="Senior Software Engineer (Hybrid)",
        company="Acme Pty Ltd",
        location="Sydney, New South Wales, Australia",
        description="Build things.",
    )


@pytest.fixture
def config_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A filled-in config folder for a made-up person (tests/fixtures/config), with data under tmp."""
    folder = tmp_path / "config"
    shutil.copytree(FIXTURE_CONFIG, folder)
    monkeypatch.setenv("JOBBOT_CONFIG_DIR", str(folder))
    return folder


@pytest.fixture
def empty_config_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """An empty config folder, as before `jobbot init`, with data under tmp."""
    folder = tmp_path / "config"
    folder.mkdir()
    monkeypatch.setenv("JOBBOT_CONFIG_DIR", str(folder))
    return folder


class _QuickAsyncio:
    """asyncio for code under test whose fixed waits are for live sites: a saved page needs none."""

    def __getattr__(self, name: str) -> Any:
        return getattr(asyncio, name)

    @staticmethod
    async def sleep(seconds: float, result: Any = None) -> Any:
        return await asyncio.sleep(min(seconds, 0.01), result)


@pytest.fixture
def quick_waits(monkeypatch: pytest.MonkeyPatch) -> None:
    """Cut the fixed waits in the apply code (polls, settling after an upload or a send) to 10 ms, in
    those modules only; Playwright's own waits are untouched. The fixture pages use no timers."""
    from jobbot.apply import agent, linkedin_page, submit
    from jobbot.mcp import tools

    for module in (agent, linkedin_page, submit, tools):
        monkeypatch.setattr(module, "asyncio", _QuickAsyncio())
