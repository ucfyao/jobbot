from __future__ import annotations

import shutil
import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest

from jobbot.db.connect import connect
from jobbot.domain.models import Platform, RawJob

REPO_CONFIG = Path(__file__).resolve().parents[1] / "config"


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
    """A config folder holding copies of the repo's example files, with data under tmp."""
    folder = tmp_path / "config"
    folder.mkdir()
    for example in [*REPO_CONFIG.glob("*.example.yaml"), *REPO_CONFIG.glob("*.example.md")]:
        (folder / example.name).write_text(example.read_text())
    shutil.copytree(REPO_CONFIG / "masters.example", folder / "masters.example")
    monkeypatch.setenv("JOBBOT_CONFIG_DIR", str(folder))
    monkeypatch.setenv("JOBBOT_DATA_DIR", str(tmp_path / "data"))
    return folder
