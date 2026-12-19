from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot.cli import app as cli
from jobbot.server import app as server
from jobbot.settings import load_settings


@pytest.fixture
def client(config_dir: Path) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    with TestClient(server.create_app(load_settings(), None)) as test_client:
        yield test_client


def items(client: TestClient) -> dict[str, dict]:
    return {item["id"]: item for item in client.get("/api/setup").json()["items"]}


def test_a_fresh_install_lists_what_is_left(client: TestClient) -> None:
    view = client.get("/api/setup").json()
    assert view["errors"] == []
    left = items(client)
    assert left["profile"]["done"] is False and "example" in left["profile"]["detail"]
    assert left["masters"]["done"] is False
    assert left["searches"]["done"] is True  # the example settings have searches
    assert left["first_run"]["done"] is False
    assert left["linkedin"] == {"id": "linkedin", "done": False, "optional": True, "detail": "not signed in"}


def test_own_profile_and_masters_tick_their_items(client: TestClient, config_dir: Path) -> None:
    profile = config_dir / "profile.yaml"
    profile.write_text(profile.read_text().replace("Alex Example", "Sam Person"))
    for master in (config_dir / "masters").glob("*.md"):
        master.write_text(master.read_text().replace("Alex Example", "Sam Person") + "\nMore.\n")
    left = items(client)
    assert left["profile"]["done"] is True
    assert left["masters"]["done"] is True, left["masters"]["detail"]


def test_runs_do_not_start_on_config_that_would_fail(client: TestClient, config_dir: Path) -> None:
    (config_dir / "profile.yaml").write_text("personal: [not, a, mapping]\n")
    assert client.get("/api/setup").json()["errors"]
    assert items(client)["profile"]["done"] is False
    refused = client.post("/api/runs", json={"stages": ["score"]})
    assert refused.status_code == 422
    assert refused.json()["detail"]["message"].startswith("Fix the config first")
    assert client.post("/api/apply", json={"dry_run": True, "limit": 1}).status_code == 422
    assert client.get("/api/task").json() is None


def test_the_cli_run_stops_before_any_stage_and_says_why(config_dir: Path, tmp_path: Path) -> None:
    runner = CliRunner()
    assert runner.invoke(cli, ["init"]).exit_code == 0
    (config_dir / "profile.yaml").write_text("personal: [not, a, mapping]\n")
    result = runner.invoke(cli, ["run", "score"])
    assert result.exit_code == 1
    brief = (tmp_path / "data" / "brief.md").read_text()
    assert "run not started" in brief and "profile.yaml" in brief
