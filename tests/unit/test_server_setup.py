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


@pytest.fixture
def fresh(empty_config_dir: Path) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    with TestClient(server.create_app(load_settings(), None)) as test_client:
        yield test_client


def test_a_fresh_install_lists_what_is_left(fresh: TestClient) -> None:
    view = fresh.get("/api/setup").json()
    assert view["errors"] == []
    left = items(fresh)
    assert left["profile"] == {
        "id": "profile",
        "done": False,
        "optional": False,
        "detail": (
            "missing: first and last name, email, phone (country code and number), location, work rights,"
            " sponsorship (yes or no), skills"
        ),
    }
    assert left["masters"]["done"] is False and left["masters"]["detail"] == "no master CV yet"
    assert left["preferences"]["done"] is False and left["preferences"]["detail"] == "nothing written yet"
    assert (
        left["searches"]["done"] is False
        and left["searches"]["detail"] == "missing: a search, the country you look for work in"
    )
    assert left["first_run"]["done"] is False
    none_set = {"id": "answers", "done": False, "optional": True, "detail": "none set: forms ask you"}
    assert left["answers"] == none_set
    assert left["linkedin"] == {"id": "linkedin", "done": False, "optional": True, "detail": "not signed in"}
    assert {item["key"] for item in view["missing"]} >= {"name", "masters", "preferences", "searches"}


def test_a_filled_config_ticks_the_required_items(client: TestClient) -> None:
    left = items(client)
    for key in ("profile", "masters", "preferences", "searches"):
        assert left[key]["done"] is True, left[key]
    assert left["answers"]["done"] is True
    assert client.get("/api/setup").json()["missing"] == []


def test_runs_do_not_start_before_the_facts_are_in(fresh: TestClient) -> None:
    refused = fresh.post("/api/runs", json={"stages": ["score"]})
    assert refused.status_code == 422
    detail = refused.json()["detail"]
    assert detail["message"].startswith("Fill these in first")
    assert any("profile.personal.first_name" in error["message"] for error in detail["errors"])
    assert fresh.get("/api/task").json() is None


def test_runs_do_not_start_on_config_that_would_fail(client: TestClient, config_dir: Path) -> None:
    (config_dir / "profile.yaml").write_text("personal: [not, a, mapping]\n")
    assert client.get("/api/setup").json()["errors"]
    assert items(client)["profile"]["done"] is False
    refused = client.post("/api/runs", json={"stages": ["score"]})
    assert refused.status_code == 422
    assert refused.json()["detail"]["message"].startswith("Fix the config first")
    assert client.post("/api/runs", json={"stages": ["apply"]}).status_code == 422
    assert client.get("/api/task").json() is None


def test_the_cli_run_stops_before_any_stage_and_says_why(config_dir: Path, tmp_path: Path) -> None:
    runner = CliRunner()
    assert runner.invoke(cli, ["init"]).exit_code == 0
    (config_dir / "profile.yaml").write_text("personal: [not, a, mapping]\n")
    result = runner.invoke(cli, ["run", "score"])
    assert result.exit_code == 1
    brief = (tmp_path / "data" / "brief.md").read_text()
    assert "run not started" in brief and "profile.yaml" in brief


def test_the_setup_says_what_each_step_needs(client: TestClient) -> None:
    needs = client.get("/api/setup").json()["stage_needs"]
    assert needs["discover"] == ["searches", "country"]
    assert "phone" in needs["apply"] and "phone" not in needs["score"]
    assert "track" not in needs
