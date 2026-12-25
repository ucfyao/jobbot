from __future__ import annotations

import shutil
import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest

from jobbot.db.connect import connect
from jobbot.domain.models import Platform, RawJob

FIXTURE_CONFIG = Path(__file__).resolve().parent / "fixtures" / "config"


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
    monkeypatch.setenv("JOBBOT_DATA_DIR", str(tmp_path / "data"))
    return folder


@pytest.fixture
def empty_config_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """An empty config folder, as before `jobbot init`, with data under tmp."""
    folder = tmp_path / "config"
    folder.mkdir()
    monkeypatch.setenv("JOBBOT_CONFIG_DIR", str(folder))
    monkeypatch.setenv("JOBBOT_DATA_DIR", str(tmp_path / "data"))
    return folder
