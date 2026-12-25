from __future__ import annotations

import json
import sys
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot import schedule
from jobbot.cli import app as cli
from jobbot.server import app as server
from jobbot.settings import load_settings


@pytest.fixture
def client(config_dir: Path) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    with TestClient(server.create_app(load_settings(), None)) as test_client:
        yield test_client


def settle(client: TestClient, until=lambda task: not task["running"]) -> dict:  # noqa: ANN001
    for _ in range(200):
        task = client.get("/api/task").json()
        if task and until(task):
            return task
        time.sleep(0.02)
    raise AssertionError("the task did not settle")


def test_a_pasted_job_needs_a_title_and_company_and_is_added_once(client: TestClient) -> None:
    unknown = client.post("/api/jobs", json={"url": "https://careers.example.com/jobs/1"})
    assert unknown.status_code == 422 and unknown.json()["detail"]["needs_details"] is True
    body = {"text": "We build things in Python.", "title": "Backend Engineer", "company": "Example"}
    added = client.post("/api/jobs", json=body).json()
    assert added["created"] is True and added["application_id"] is not None
    assert client.get(f"/api/jobs/{added['application_id']}").json()["status"] == "discovered"
    again = client.post("/api/jobs", json=body).json()
    assert again["created"] is False and again["note"] == "getting ready"
    assert client.post("/api/jobs", json={}).status_code == 422


def test_accounts_show_saved_sessions_and_when_they_expire(client: TestClient, tmp_path: Path) -> None:
    assert all(not account["saved"] for account in client.get("/api/accounts").json())
    profiles = tmp_path / "data" / "profiles"
    profiles.mkdir(parents=True, exist_ok=True)
    state = {"cookies": [{"name": "li_at", "value": "x", "expires": 1893456000}], "origins": []}
    (profiles / "linkedin.json").write_text(json.dumps(state))
    linkedin = next(a for a in client.get("/api/accounts").json() if a["platform"] == "linkedin")
    assert linkedin["saved"] is True and linkedin["expires_at"].startswith("2030-01-01")


def test_signing_in_waits_for_the_person(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def fake_login(platform, state, *, say, press_enter):  # noqa: ANN001, ANN202
        say(f"opened {platform}")
        await press_enter()
        state.write_text("{}")
        return True

    monkeypatch.setattr("jobbot.browser.login.login", fake_login)
    assert client.post("/api/accounts/myspace/login").status_code == 404
    assert client.post("/api/accounts/indeed/login").json()["kind"] == "login"
    task = settle(client, until=lambda t: t["decisions"])
    decision = task["decisions"][0]
    assert decision["kind"] == "signin"
    client.post(f"/api/decisions/{decision['id']}", json={"answer": "continue"})
    task = settle(client)
    assert task["error"] is None
    assert next(a for a in client.get("/api/accounts").json() if a["platform"] == "indeed")["saved"]


def test_the_schedule_is_installed_and_removed(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    jobs: list[schedule.Job] = []
    monkeypatch.setattr(sys, "platform", "darwin")
    monkeypatch.setattr(schedule, "install", lambda job: jobs.append(job) or Path("/x.plist"))
    monkeypatch.setattr(schedule, "remove", lambda: jobs.clear() or True)

    def installed() -> schedule.Installed | None:
        if not jobs:
            return None
        job = jobs[-1]
        return schedule.Installed(job.hour, job.minute, job.arguments[1:], "state = not running", "")

    monkeypatch.setattr(schedule, "installed", installed)
    assert client.get("/api/schedule").json()["installed"] is False
    assert client.put("/api/schedule", json={"at": "25:00"}).status_code == 422
    assert client.put("/api/schedule", json={"at": "07:30", "stages": ["nope"]}).status_code == 422
    view = client.put("/api/schedule", json={"at": "07:30", "stages": ["find_jobs", "score_jobs"]}).json()
    assert view["installed"] and view["at"] == "07:30" and view["stages"] == ["find_jobs", "score_jobs"]
    assert client.delete("/api/schedule").json()["installed"] is False
