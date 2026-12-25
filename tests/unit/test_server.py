from __future__ import annotations

import asyncio
import threading
import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot.apply.base import Filled
from jobbot.cli import app as cli
from jobbot.db import connect as db_connect
from jobbot.db import repo
from jobbot.db.connect import connect
from jobbot.db.run_log import RunLog
from jobbot.domain import state
from jobbot.domain.ats import initial_ats
from jobbot.domain.models import Actor, ApplyRun, Evaluation, GhostRisk, Platform, RawJob, Status
from jobbot.domain.state import InvalidTransition
from jobbot.llm.provider import ProviderError
from jobbot.llm.quota import QuotaGuard
from jobbot.llm.usage import Attempt, LimitWindow, Usage
from jobbot.pipeline.apply import ApplyReport
from jobbot.pipeline.cover import CoverReport
from jobbot.server import app as server
from jobbot.settings import load_settings


def add(conn, n: int, score: int, *, platform: Platform = Platform.LINKEDIN, drafted: bool = True) -> int:  # noqa: ANN001
    raw = RawJob(
        source=platform.value,
        source_id=str(n),
        platform=platform,
        url=f"https://example.com/{n}",
        title=f"Engineer {n}",
        company=f"Company {n}",
        location="Sydney",
        description=f"Job {n} uses Python.",
    )
    job, _ = repo.add_discovered(conn, raw, ats=initial_ats(raw))
    repo.add_evaluation(
        conn,
        Evaluation(
            job_id=job.id,
            score=score,
            ghost_risk=GhostRisk.LOW,
            reasons=["python"],
            provider="fake",
            prompt_version="1",
        ),
    )
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    repo.transition(conn, app.id, Status.SCORED, actor=Actor.SYSTEM)
    if drafted:
        repo.transition(conn, app.id, Status.DRAFTED, actor=Actor.SYSTEM)
        repo.update_application(conn, app.id, cv_path=Path("/nonexistent/cv.pdf"))
    return app.id


@pytest.fixture
def client(config_dir: Path, tmp_path: Path) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    static = tmp_path / "dist"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html><title>jobbot</title>")
    with TestClient(server.create_app(load_settings(), static)) as test_client:
        yield test_client


@pytest.fixture
def db(client: TestClient, tmp_path: Path) -> Iterator:  # noqa: ANN001
    conn = connect(tmp_path / "data" / "jobbot.db")
    yield conn
    conn.close()


def settle(client: TestClient, until=lambda task: not task["running"]) -> dict:  # noqa: ANN001
    for _ in range(200):
        task = client.get("/api/task").json()
        if task and until(task):
            return task
        time.sleep(0.02)
    raise AssertionError("the task did not settle")


def texts(task: dict, kind: str = "item") -> list[str]:
    return [event["text"] for event in task["events"] if event["kind"] == kind]


def test_the_schema_is_brought_up_to_date_once_at_start_not_on_each_request(
    config_dir: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    static = tmp_path / "dist"
    static.mkdir()
    (static / "index.html").write_text("<!doctype html><title>jobbot</title>")
    runs: list[object] = []
    real = db_connect.create_schema
    monkeypatch.setattr(db_connect, "create_schema", lambda conn: (runs.append(conn), real(conn)))
    with TestClient(server.create_app(load_settings(), static)) as test_client:
        assert len(runs) == 1
        for path in ("/api/status", "/api/jobs", "/api/board", "/api/jobs"):
            assert test_client.get(path).status_code == 200
    assert len(runs) == 1


def test_jobs_are_listed_filtered_and_shown(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    add(db, 2, 60, platform=Platform.INDEED)
    add(db, 3, 75, drafted=False)
    page = client.get("/api/jobs", params={"sort": "score"}).json()
    assert page["total"] == 3 and [item["score"] for item in page["items"]] == [90, 75, 60]
    assert page["items"][0]["reasons"] == ["python"]
    drafted = client.get("/api/jobs", params={"status": "drafted", "min_score": 70}).json()
    assert [item["application_id"] for item in drafted["items"]] == [a]
    assert client.get("/api/jobs", params={"platform": "indeed"}).json()["total"] == 1
    assert client.get("/api/jobs", params={"q": "company 3"}).json()["total"] == 1
    detail = client.get(f"/api/jobs/{a}").json()
    assert detail["description"] == "Job 1 uses Python." and detail["reasons"] == ["python"]
    assert [event["to_status"] for event in detail["events"]] == ["discovered", "scored", "drafted"]
    assert detail["has_cv"] is False and client.get(f"/api/applications/{a}/cv").status_code == 404
    assert client.get("/api/jobs/999").status_code == 404
    status = client.get("/api/status").json()
    assert status["by_status"] == {"drafted": 2, "scored": 1} and status["caps"]["score_jobs"] == 80


def test_a_dry_run_shows_its_notes_answers_and_screenshot(client: TestClient, db, tmp_path: Path) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    shot = tmp_path / "data" / "traces" / str(a) / "filled.png"
    shot.parent.mkdir(parents=True)
    shot.write_bytes(b"\x89PNG")
    outside = tmp_path / "elsewhere.png"
    outside.write_bytes(b"\x89PNG")
    first = repo.record_apply_run(
        db, ApplyRun(application_id=a, applier="agent", result="blocked", screenshot=outside)
    )
    run = ApplyRun(
        application_id=a, applier="agent", result="dry_run", reason="assumed AUD", steps=24, screenshot=shot
    )
    last = repo.record_apply_run(db, run)
    repo.log_answer(db, a, "Email", "alex@example.com", "config", last)
    repo.log_answer(db, a, "How did you hear about us?", "LinkedIn", "agent", last)
    tries = client.get(f"/api/jobs/{a}").json()["tries"]
    assert [t["id"] for t in tries] == [last, first]  # newest first
    assert (tries[0]["result"], tries[0]["notes"], tries[0]["steps"], tries[0]["has_screenshot"]) == (
        "dry_run",
        "assumed AUD",
        24,
        True,
    )
    assert [(x["question"], x["source"]) for x in tries[0]["answers"]] == [
        ("Email", "config"),
        ("How did you hear about us?", "agent"),
    ]
    assert client.get(f"/api/applications/{a}/tries/{last}/screenshot").content == b"\x89PNG"
    assert tries[1]["has_screenshot"] is False  # only files under data/traces are served
    assert client.get(f"/api/applications/{a}/tries/{first}/screenshot").status_code == 404
    assert client.get(f"/api/applications/999/tries/{last}/screenshot").status_code == 404


def test_a_job_jobbot_could_not_read_takes_a_pasted_description(client: TestClient, db) -> None:  # noqa: ANN001
    raw = RawJob(
        source="manual",
        source_id="x",
        platform=Platform.MANUAL,
        url="https://example.com/x",
        title="Dev",
        company="Co",
    )
    job, _ = repo.add_discovered(db, raw, ats=initial_ats(raw))
    app = repo.application_for_job(db, job.id)
    assert app is not None
    assert client.get(f"/api/jobs/{app.id}").json()["enriched"] is False
    repo.mark_enriched(db, job.id)  # the page could not be read
    assert client.get(f"/api/jobs/{app.id}").json()["enriched"] is True

    assert client.put(f"/api/jobs/{app.id}/description", json={"text": "  "}).status_code == 422
    saved = client.put(f"/api/jobs/{app.id}/description", json={"text": "Build APIs in Python."})
    assert saved.status_code == 200, saved.text
    detail = client.get(f"/api/jobs/{app.id}").json()
    assert (
        detail["description"] == "Build APIs in Python." and detail["status"] == "discovered"
    )  # scored next run
    again = client.put(f"/api/jobs/{app.id}/description", json={"text": "Something else."})
    assert again.status_code == 409  # a description is not overwritten
    assert client.put("/api/jobs/999/description", json={"text": "x"}).status_code == 404


def test_notes_are_kept_per_application_newest_first(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    b = add(db, 2, 80)
    assert client.get(f"/api/jobs/{a}").json()["notes"] == []
    assert client.post(f"/api/applications/{a}/notes", json={"text": "  "}).status_code == 422
    assert client.post("/api/applications/999/notes", json={"text": "x"}).status_code == 404
    first = client.post(f"/api/applications/{a}/notes", json={"text": "Called the recruiter"}).json()
    client.post(f"/api/applications/{a}/notes", json={"text": "  Technical round on Monday  "})
    notes = client.get(f"/api/jobs/{a}").json()["notes"]
    assert [n["text"] for n in notes] == ["Technical round on Monday", "Called the recruiter"]
    assert client.get(f"/api/jobs/{b}").json()["notes"] == []  # each application has its own

    assert client.delete(f"/api/applications/{b}/notes/{first['id']}").status_code == 404  # not b's note
    assert client.delete(f"/api/applications/{a}/notes/{first['id']}").status_code == 204
    assert [n["text"] for n in client.get(f"/api/jobs/{a}").json()["notes"]] == ["Technical round on Monday"]


def test_a_note_can_be_corrected_and_the_list_shows_the_newest(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    b = add(db, 2, 80)
    old = client.post(f"/api/applications/{a}/notes", json={"text": "Salary 150k"}).json()
    client.post(f"/api/applications/{a}/notes", json={"text": "HR call booked"})
    url = f"/api/applications/{a}/notes/{old['id']}"
    assert client.put(url, json={"text": " "}).status_code == 422
    assert client.put(f"/api/applications/{b}/notes/{old['id']}", json={"text": "x"}).status_code == 404
    edited = client.put(url, json={"text": " Salary 160k "}).json()
    assert (edited["text"], edited["created_at"]) == ("Salary 160k", old["created_at"])
    notes = client.get(f"/api/jobs/{a}").json()["notes"]
    assert [n["text"] for n in notes] == ["HR call booked", "Salary 160k"]  # an edit does not move it up
    listed = {job["application_id"]: job["last_note"] for job in client.get("/api/jobs").json()["items"]}
    assert listed == {a: "HR call booked", b: None}


def test_the_interview_board_moves_applications_between_lanes(client: TestClient, db) -> None:  # noqa: ANN001
    def sent(n: int) -> int:
        app_id = add(db, n, 80)
        repo.transition(db, app_id, Status.READY, actor=Actor.HUMAN)
        repo.transition(db, app_id, Status.SUBMITTED, actor=Actor.HUMAN)
        return app_id

    a, b = sent(1), sent(2)
    add(db, 3, 70)  # drafted, not sent: not on the board
    client.post(f"/api/applications/{a}/notes", json={"text": "HR call booked"})

    def lanes() -> dict[str, list[int]]:
        board = client.get("/api/board").json()
        return {lane["id"]: [card["application_id"] for card in lane["cards"]] for lane in board["lanes"]}

    assert list(lanes()) == [
        "applied",
        "replied",
        "screening",
        "assessment",
        "interviews",
        "final",
        "offer",
        "closed",
    ]
    assert lanes()["applied"] == [a, b]
    card = client.get("/api/board").json()["lanes"][0]["cards"][0]
    assert card["company"] == "Company 1" and card["last_note"] == "HR call booked" and card["days"] == 0

    move = lambda app_id, lane: client.post(f"/api/applications/{app_id}/lane", json={"lane": lane})  # noqa: E731
    assert move(a, "screening").status_code == 200
    assert move(a, "final").status_code == 200  # a stage change within interviews
    assert move(b, "closed").status_code == 200
    assert lanes()["final"] == [a] and lanes()["closed"] == [b] and lanes()["applied"] == []
    detail = client.get(f"/api/jobs/{a}").json()
    assert detail["status"] == "interview" and detail["round"] == "final"
    assert [e["note"] for e in detail["events"]][-2:] == ["Screening", "Final round"]

    assert move(b, "screening").status_code == 409  # rejected is final
    assert move(a, "nowhere").status_code == 422
    assert move(999, "offer").status_code == 404
    assert move(a, "offer").status_code == 200 and lanes()["offer"] == [a]


def test_a_cv_is_edited_only_while_it_waits_to_be_sent(
    client: TestClient,
    db,  # noqa: ANN001
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def printed(html: str, out: Path) -> Path:
        out.write_text(html)
        return out

    monkeypatch.setattr("jobbot.pipeline.draft.render_pdf", printed)
    app_id = add(db, 1, 90)
    folder = tmp_path / "out" / "1"
    folder.mkdir(parents=True)
    (folder / "cv.txt").write_text("Alex Example\n\nSUMMARY\nOld words.")
    repo.update_application(db, app_id, cv_path=folder / "cv.pdf")
    detail = client.get(f"/api/jobs/{app_id}").json()
    assert detail["cv_text"] == "# Alex Example\n\n## Summary\n\nOld words."
    assert detail["masters"] == ["fullstack"]

    saved = client.put(
        f"/api/applications/{app_id}/cv", json={"text": "# Alex Example\n\n## Summary\n\nNew words."}
    )
    assert saved.status_code == 200
    assert client.get(f"/api/jobs/{app_id}").json()["cv_text"] == "# Alex Example\n\n## Summary\n\nNew words."
    assert "New words." in (folder / "cv.pdf").read_text()
    assert (folder / "cv.txt").read_text() == "Alex Example\n\nSUMMARY\nNew words."
    unknown = client.put(f"/api/applications/{app_id}/cv", json={"text": "# Alex\n\n## Awards\n\nBest"})
    assert unknown.status_code == 422 and "Awards" in unknown.json()["detail"]
    assert client.put(f"/api/applications/{app_id}/cv", json={"text": " "}).status_code == 422
    assert client.put("/api/applications/999/cv", json={"text": "x"}).status_code == 404

    redraft = lambda app, **body: client.post(f"/api/applications/{app}/redraft", json=body)  # noqa: E731
    assert redraft(app_id, master="nope", requests="").status_code == 422
    assert redraft(999, requests="").status_code == 404
    waiting = add(db, 2, 80, drafted=False)  # scored, no CV yet
    assert client.put(f"/api/applications/{waiting}/cv", json={"text": "x"}).status_code == 409
    assert redraft(waiting, requests="").status_code == 409


def test_review_moves_drafts_and_writes_cover_letters(
    client: TestClient,
    db,
    monkeypatch: pytest.MonkeyPatch,  # noqa: ANN001
) -> None:
    started: list[list[str]] = []

    def stages_work(settings, names, *, brief=False, config_dir=None):  # noqa: ANN001, ANN202
        started.append(names)

        async def work(task) -> None:  # noqa: ANN001
            task.say("cover: 1 written")

        return work

    monkeypatch.setattr(server, "_stages_work", stages_work)
    a, b = add(db, 1, 90), add(db, 2, 80)
    moved = client.post("/api/review", json={"application_ids": [a, 999], "decision": "ready"}).json()
    assert moved[0] == {"application_id": a, "status": "ready", "error": None} and moved[1]["error"]
    assert started == [["write_cover_letters"]] and texts(settle(client)) == ["cover: 1 written"]
    client.post("/api/review", json={"application_ids": [b], "decision": "skip"})
    assert repo.get_application(db, b).status == Status.SKIPPED  # type: ignore[union-attr]
    assert started == [["write_cover_letters"]]  # skipping writes nothing

    # A skip can be taken back; a ready one can go back to review.
    assert client.post(f"/api/applications/{b}/restore").json()["status"] == "drafted"
    assert client.post(f"/api/applications/{b}/restore").status_code == 409  # not skipped any more
    assert client.post("/api/applications/999/restore").status_code == 404
    [back] = client.post("/api/review", json={"application_ids": [a], "decision": "draft"}).json()
    assert back["status"] == "drafted"

    # Ready again with its letter already written: no new run.
    repo.update_application(db, a, cover_path=Path("/nonexistent/cover.pdf"))
    client.post("/api/review", json={"application_ids": [a], "decision": "ready"})
    assert started == [["write_cover_letters"]]


def test_a_cover_letter_is_edited_by_hand(
    client: TestClient,
    db,  # noqa: ANN001
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    async def printed(html: str, out: Path) -> Path:
        out.write_text(html)
        return out

    monkeypatch.setattr("jobbot.pipeline.cover.render_pdf", printed)
    a = add(db, 1, 90)
    save = lambda text, app=a: client.put(f"/api/applications/{app}/cover", json={"text": text})  # noqa: E731
    repo.update_application(db, a, cv_path=tmp_path / "cv.pdf")
    assert save("Dear Acme").status_code == 409  # no letter yet
    todo = "cover: has [TODO] placeholders to fill in"
    flags = ["Banned words: robust", "cover: Banned words: eager", todo]
    repo.update_application(db, a, cover_path=tmp_path / "cover.pdf", risk_flags=flags)

    assert save("Dear Acme,\n\nI like [TODO: what].").status_code == 200
    assert client.get(f"/api/jobs/{a}").json()["risk_flags"] == ["Banned words: robust", todo]
    assert save("Dear Acme,\n\nI like billing.").status_code == 200
    detail = client.get(f"/api/jobs/{a}").json()
    assert detail["cover_text"] == "Dear Acme,\n\nI like billing."
    assert detail["risk_flags"] == ["Banned words: robust"]
    assert "I like billing." in (tmp_path / "cover.pdf").read_text()
    assert save(" ").status_code == 422 and save("x", 999).status_code == 404


@pytest.mark.parametrize("stuck", [False, True])
def test_an_application_sent_by_hand_is_recorded_whether_jobbot_could_fill_it_or_not(
    client: TestClient,
    db,  # noqa: ANN001
    stuck: bool,
) -> None:
    a = add(db, 1, 90)
    repo.transition(db, a, Status.READY, actor=Actor.SYSTEM)
    if stuck:
        repo.record_apply_run(
            db, ApplyRun(application_id=a, applier="agent", result="blocked", reason="captcha")
        )
    listed = client.get(f"/api/jobs/{a}").json()
    assert listed["status"] == "ready" and listed["stuck"] == ("captcha" if stuck else None)
    assert client.post(f"/api/applications/{a}/outcome", json={"outcome": "submitted"}).status_code == 200
    app = repo.get_application(db, a)
    assert app is not None and app.status == Status.SUBMITTED and app.submitted_at is not None
    assert app.confirmed and client.get(f"/api/jobs/{a}").json()["stuck"] is None


def test_a_send_without_a_confirmation_is_confirmed_or_put_back(client: TestClient, db) -> None:  # noqa: ANN001
    a, b = add(db, 1, 90), add(db, 2, 90)
    for app_id in (a, b):
        repo.transition(db, app_id, Status.READY, actor=Actor.HUMAN)
        repo.transition(db, app_id, Status.SUBMITTED, actor=Actor.SYSTEM, confirmed=False)
    detail = client.get(f"/api/jobs/{a}").json()
    assert detail["status"] == "submitted" and not detail["confirmed"] and "ready" in detail["moves"]
    # Apply, from a selection under All, never puts a sent one back: only It was not sent does.
    [moved] = client.post("/api/review", json={"application_ids": [a], "decision": "ready"}).json()
    assert moved["error"] and repo.get_application(db, a).status == Status.SUBMITTED  # type: ignore[union-attr]
    assert client.post(f"/api/applications/{a}/sent").status_code == 200
    detail = client.get(f"/api/jobs/{a}").json()
    assert detail["confirmed"] and "ready" not in detail["moves"]
    assert detail["events"][-1]["note"] == "you confirmed it was sent"
    assert client.post(f"/api/applications/{a}/sent").status_code == 409  # nothing left to confirm

    [moved] = client.post("/api/review", json={"application_ids": [b], "decision": "not_sent"}).json()
    assert moved["status"] == "ready"
    app = repo.get_application(db, b)
    assert app is not None and app.submitted_at is None and app.confirmed
    assert client.post(f"/api/applications/{b}/undo").status_code == 409


def test_the_dashboard_reads_its_words_and_lists_from_the_server(client: TestClient) -> None:
    states = client.get("/api/states").json()
    assert states["words"] == {str(s): word for s, word in state.WORDS.items()}
    assert states["lists"] == {"new": ["drafted"], "applying": ["ready"], "applied": [
        "submitted", "replied", "interview", "rejected", "offer", "ghosted"
    ]}  # fmt: skip
    assert list(states["rounds"]) == ["screening", "assessment", "interviews", "final"]


def test_news_is_recorded(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    assert client.post(f"/api/applications/{a}/outcome", json={"outcome": "replied"}).status_code == 409
    repo.transition(db, a, Status.READY, actor=Actor.HUMAN)
    answer = client.post(f"/api/applications/{a}/outcome", json={"outcome": "submitted", "note": "by hand"})
    assert answer.json()["status"] == "submitted"
    assert (
        client.post(f"/api/applications/{a}/outcome", json={"outcome": "interview"}).json()["status"]
        == "interview"
    )
    stats = client.get("/api/stats").json()
    counts = {step["key"]: step["count"] for step in stats["funnel"]}
    assert (counts["sent"], counts["answered"], counts["interview"]) == (1, 1, 1)
    assert stats["by"]["source"][0]["key"] == "linkedin" and len(stats["weekly"]) == 12
    assert client.get("/api/stats?days=7").json()["days"] == 7


def test_the_last_news_can_be_taken_back(client: TestClient, db) -> None:  # noqa: ANN001
    app_id = add(db, 1, 90)
    url = f"/api/applications/{app_id}"
    assert client.post(f"{url}/undo").status_code == 409  # no news yet
    assert client.post("/api/applications/99/undo").status_code == 404

    repo.transition(db, app_id, Status.READY, actor=Actor.HUMAN)
    client.post(f"{url}/outcome", json={"outcome": "submitted"})
    assert client.post(f"{url}/undo").json()["status"] == "ready"
    app = repo.get_application(db, app_id)
    assert app and app.submitted_at is None
    assert client.post(f"{url}/undo").status_code == 409  # an undo is not undone

    client.post(f"{url}/outcome", json={"outcome": "submitted"})
    client.post(f"{url}/lane", json={"lane": "replied"})
    client.post(f"{url}/lane", json={"lane": "closed"})
    assert client.post(f"{url}/undo").json()["status"] == "replied"
    app = repo.get_application(db, app_id)
    assert app and app.outcome == "replied" and app.submitted_at is not None
    assert client.post(f"{url}/undo").status_code == 409

    client.post(f"{url}/lane", json={"lane": "screening"})
    assert client.post(f"{url}/undo").json()["status"] == "replied"
    assert client.get(f"/api/jobs/{app_id}").json()["round"] is None

    # What jobbot recorded itself is not the person's to take back here.
    repo.transition(db, app_id, Status.INTERVIEW, actor=Actor.SYSTEM, note="email from HR: a call")
    assert client.post(f"{url}/undo").status_code == 409


def test_a_run_from_the_dashboard_is_kept_in_the_history(client: TestClient, tmp_path: Path) -> None:
    assert client.post("/api/runs", json={"stages": ["fly"]}).status_code == 422
    assert client.post("/api/task/stop").status_code == 409
    assert client.get("/api/task").json() is None
    state = client.post("/api/runs", json={"stages": ["check_replies"]}).json()
    assert state["label"] == "run: Check replies" and state["running"] and state["run_id"]
    task = settle(client)
    assert task["error"] is None
    assert texts(task, "end") == ["0 to follow up, 0 without a reply"]
    assert [s["stage"] for s in task["stages"]] == ["check_replies"] and task["stages"][0]["state"] == "done"
    assert "# jobbot" in (tmp_path / "data" / "brief.md").read_text()

    [run] = client.get("/api/runs").json()
    assert (run["id"], run["kind"], run["trigger"], run["outcome"]) == (
        state["run_id"],
        "run",
        "dashboard",
        "ok",
    )
    assert run["summary"] == "nothing waiting"
    detail = client.get(f"/api/runs/{run['id']}").json()
    assert [(e["stage"], e["kind"]) for e in detail["events"]][-1] == ("check_replies", "end")
    assert client.get("/api/runs/999").status_code == 404
    assert client.get("/api/brief").status_code == 404


def test_every_send_waits_for_a_click(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    shot = tmp_path / "form.png"
    shot.write_bytes(b"\x89PNG fake")
    answers: list[object] = []

    async def apply_ready(
        settings, conn, material, *, approve, manual, dry_run, limit, only, warn, hold, **_
    ):  # noqa: ANN001, ANN003, ANN202
        warn("LinkedIn jobs are waiting")
        answers.append(await manual("Visa sponsorship?"))
        answers.append(
            await approve(
                Filled(
                    submit_selector="#send",
                    summary="Acme",
                    fields={"Email": "a@b"},
                    sources={"Email": "config"},
                    screenshot=shot,
                )
            )
        )
        answers.append(await approve(Filled(submit_selector="#send", summary="Beta")))
        assert limit == 5  # submit.max_per_run
        return ApplyReport(submitted=1, filled=1, lines=["Acme: sent", "Beta: filled"])

    monkeypatch.setattr("jobbot.apply.session.apply_ready", apply_ready)
    client.post("/api/runs", json={"stages": ["apply_to_jobs"], "dry_run": False})
    assert (
        client.post("/api/runs", json={"stages": ["check_replies"]}).status_code == 409
    )  # one task at a time

    task = settle(client, lambda t: t["decisions"])
    question = task["decisions"][0]
    assert question["kind"] == "manual" and question["question"] == "Visa sponsorship?"
    client.post(f"/api/decisions/{question['id']}", json={"answer": "continue"})

    send = settle(client, lambda t: t["decisions"] and t["decisions"][0]["kind"] == "send")["decisions"][0]
    assert send["summary"] == "Acme" and send["fields"] == {"Email": "a@b"} and send["has_screenshot"]
    assert send["sources"] == {"Email": "config"}
    assert client.get(f"/api/decisions/{send['id']}/screenshot").content == b"\x89PNG fake"
    client.post(f"/api/decisions/{send['id']}", json={"answer": "send"})

    second = settle(client, lambda t: t["decisions"] and t["decisions"][0]["summary"] == "Beta")["decisions"][
        0
    ]
    assert client.post(f"/api/decisions/{send['id']}", json={"answer": "send"}).status_code == 404  # answered
    client.post(f"/api/decisions/{second['id']}", json={"answer": "decline"})

    task = settle(client)
    assert answers == ["continue", True, False]
    assert task["label"] == "apply" and texts(task)[0] == "LinkedIn jobs are waiting"
    assert texts(task, "end")[-1].startswith("applied 1, filled in 1")
    assert len(texts(task, "end")) == 1  # the stage ends once
    [run] = client.get("/api/runs").json()
    assert run["kind"] == "apply" and run["summary"].startswith("applied 1")
    assert "Acme: sent" in (tmp_path / "data" / "brief.md").read_text()


def test_a_mail_read_that_fails_or_stops_says_so_in_its_outcome(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    results = [("", ["gmail: token expired"], ""), ("2 emails read; ", [], "quota")]

    async def read_mail(conn, llm, settings):  # noqa: ANN001, ANN202
        return results.pop(0)

    monkeypatch.setattr("jobbot.pipeline.runner._read_mail", read_mail)
    outcomes = []
    for _ in range(2):
        client.post("/api/mail/sync")
        task = settle(client)
        [run] = [r for r in client.get("/api/runs").json() if r["id"] == task["run_id"]]
        outcomes.append((run["outcome"], task["stages"][0]["errors"]))
    assert outcomes == [("error", ["gmail: token expired"]), ("stopped", [])]


def test_a_dry_run_never_asks(client: TestClient, db, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: ANN001
    answers: list[bool] = []
    asked_for: list[list[int] | None] = []

    async def apply_ready(
        settings, conn, material, *, approve, manual, dry_run, limit, only, warn, hold, **_
    ):  # noqa: ANN001, ANN003, ANN202
        answers.append(await approve(Filled(submit_selector="#send")))
        asked_for.append(only)
        return ApplyReport(filled=1)

    monkeypatch.setattr("jobbot.apply.session.apply_ready", apply_ready)
    client.post("/api/runs", json={"stages": ["apply_to_jobs"]})
    task = settle(client)
    assert answers == [False] and task["label"] == "apply (dry run)" and task["decisions"] == []

    # One application only, and only when it is ready.
    a = add(db, 1, 90)
    one = {"stages": ["apply_to_jobs"], "application_ids": [a]}
    assert client.post("/api/runs", json=one).status_code == 409
    repo.transition(db, a, Status.READY, actor=Actor.HUMAN)
    assert client.post("/api/runs", json=one).status_code == 200
    settle(client)
    assert asked_for == [None, [a]]


def test_a_run_takes_only_the_chosen_applications(client: TestClient, db, config_dir: Path) -> None:  # noqa: ANN001
    ids = [add(db, n, score) for n, score in ((1, 90), (2, 95), (3, 99))]
    listed = client.get("/api/jobs").json()["items"]
    assert {tuple(item["waiting_for"]) for item in listed} == {("approve_cvs",)}
    assert client.get("/api/status").json()["waiting"]["approve_cvs"] == 3
    chosen = {"stages": ["approve_cvs"], "application_ids": ids[:1]}
    assert client.post("/api/runs", json=chosen).status_code == 422  # not a step for chosen ones
    for app_id in ids:
        repo.transition(db, app_id, Status.READY, actor=Actor.HUMAN)
    waiting = client.get(f"/api/jobs/{ids[0]}").json()["waiting_for"]
    assert waiting == ["write_cover_letters", "apply_to_jobs"]


def test_a_whole_run_approves_and_goes_on_to_apply(
    client: TestClient,
    db,  # noqa: ANN001
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    good, low, flagged = add(db, 1, 90), add(db, 2, 70), add(db, 3, 95)
    repo.update_application(db, flagged, risk_flags=["judge: stretch"])
    order: list[str] = []

    async def apply_ready(settings, conn, material, **options):  # noqa: ANN001, ANN003, ANN202
        order.extend(str(app.id) for app in repo.pending(conn, repo.Stage.APPLY_TO_JOBS))
        return ApplyReport(filled=1)

    async def cover(conn, llm, material, cfg, **options):  # noqa: ANN001, ANN003, ANN202
        return CoverReport(written=1)

    monkeypatch.setattr("jobbot.apply.session.apply_ready", apply_ready)
    monkeypatch.setattr("jobbot.pipeline.cover.cover", cover)
    client.post("/api/runs", json={"stages": ["check_replies", "apply_to_jobs", "approve_cvs"]})
    task = settle(client)
    assert task["label"] == "run: Approve CVs, Write cover letters, Apply to jobs, Check replies (dry run)"
    assert [s["stage"] for s in task["stages"]] == [
        "approve_cvs",
        "write_cover_letters",
        "apply_to_jobs",
        "check_replies",
    ]
    assert order == [str(good)]
    assert texts(task)[:3] == ["90 → ready", "left for you: score 70, below 85", "left for you: 1 to check"]
    assert {i: repo.get_application(db, i).status for i in (low, flagged)} == {  # type: ignore[union-attr]
        low: Status.DRAFTED,
        flagged: Status.DRAFTED,
    }


@pytest.mark.parametrize(
    ("body", "stages", "needs"),
    [
        ({}, ["write_cover_letters", "apply_to_jobs"], True),  # the letter is written first
        ({"letters": False}, ["apply_to_jobs"], False),  # "Fill in the form without the letter"
    ],
)
def test_forms_wait_for_the_letter_unless_the_person_says_otherwise(
    client: TestClient,
    db,  # noqa: ANN001
    monkeypatch: pytest.MonkeyPatch,
    body: dict,
    stages: list[str],
    needs: bool,
) -> None:
    a = add(db, 1, 90)
    repo.transition(db, a, Status.READY, actor=Actor.HUMAN)
    asked: list[bool] = []

    async def apply_ready(settings, conn, material, *, need_letter, **options):  # noqa: ANN001, ANN003, ANN202
        asked.append(need_letter)
        return ApplyReport(filled=1)

    async def cover(conn, llm, material, cfg, **options):  # noqa: ANN001, ANN003, ANN202
        return CoverReport()

    monkeypatch.setattr("jobbot.apply.session.apply_ready", apply_ready)
    monkeypatch.setattr("jobbot.pipeline.cover.cover", cover)
    client.post("/api/runs", json={"stages": ["apply_to_jobs"], "application_ids": [a], **body})
    task = settle(client)
    assert [s["stage"] for s in task["stages"]] == stages and asked == [needs]
    assert task["label"] == "apply (dry run)" and task["summary"].startswith("applied 0, filled in 1")


def test_usage_before_and_after_the_first_call(
    client: TestClient,
    db,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,  # noqa: ANN001
) -> None:
    binary = tmp_path / "claude"
    binary.write_text("")
    monkeypatch.setenv("JOBBOT_CLAUDE_BIN", str(binary))
    monkeypatch.setattr("jobbot.llm.cli_base._CANDIDATES", {})
    monkeypatch.setattr("jobbot.llm.cli_base.shutil.which", lambda name: None)
    empty = client.get("/api/usage").json()
    assert [(p["id"], p["installed"], p["windows"]) for p in empty["programs"]] == [
        ("claude", True, []),
        ("codex", False, []),
    ]
    assert empty["days"] == [] and empty["recent"] == []

    now = datetime.now(UTC)
    guard = QuotaGuard(db, {})
    gone, later = (
        LimitWindow(300, 90, now - timedelta(minutes=1)),
        LimitWindow(10080, 18, now + timedelta(days=2)),
    )
    guard.record(
        "score_jobs", "claude", Attempt("ok", 6, "", Usage(1000, 3000, 90), [gone, later]), model="sonnet"
    )
    guard.record(
        "tailor_cvs", "codex", Attempt("limit", 2, "Limit reached", resets_at=now + timedelta(hours=1))
    )
    seen = client.get("/api/usage").json()
    claude, codex = seen["programs"]
    assert [(w["minutes"], w["used_percent"]) for w in claude["windows"]] == [(300, None), (10080, 18)]
    assert claude["stopped_until"] is None and codex["stopped_until"]
    assert len(seen["days"]) == 14 and seen["days"][-1]["calls"] == {"claude": 1, "codex": 1}
    assert seen["days"][-1]["tokens"]["claude"] == 4090 and seen["calls_today"] == {
        "score_jobs": 1,
        "tailor_cvs": 1,
    }
    assert [(c["stage"], c["input_tokens"], c["error"]) for c in seen["recent"]] == [
        ("tailor_cvs", None, "Limit reached"),
        ("score_jobs", 4000, ""),
    ]
    assert [s["program"] for s in client.get("/api/status").json()["stopped"]] == ["codex"]


def test_refreshing_asks_codex_for_its_limits(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def limits(self) -> list[LimitWindow]:  # noqa: ANN001
        return [LimitWindow(43200, 16, datetime.now(UTC) + timedelta(days=9))]

    async def refuse(self) -> list[LimitWindow]:  # noqa: ANN001
        raise ProviderError("not signed in")

    monkeypatch.setattr("jobbot.llm.codex_cli.CodexCLI.limits", limits)
    codex = client.post("/api/usage/refresh").json()["programs"][1]
    assert [(w["minutes"], w["used_percent"]) for w in codex["windows"]] == [(43200, 16)]
    monkeypatch.setattr("jobbot.llm.codex_cli.CodexCLI.limits", refuse)
    refused = client.post("/api/usage/refresh")
    assert refused.status_code == 502 and "not signed in" in refused.json()["detail"]


def test_apply_does_not_wait_for_letters_whose_calls_are_off(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[bool] = []

    async def apply_ready(settings, conn, material, *, need_letter, **options):  # noqa: ANN001, ANN003, ANN202
        asked.append(need_letter)
        return ApplyReport(filled=1)

    monkeypatch.setattr("jobbot.apply.session.apply_ready", apply_ready)
    body = {"name": "settings.yaml", "values": {"models.write_cover_letters.calls_a_day": 0}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    client.post("/api/runs", json={"stages": ["apply_to_jobs"]})
    assert [s["stage"] for s in settle(client)["stages"]] == ["apply_to_jobs"] and asked == [False]


def test_a_run_waiting_for_the_person_can_be_stopped(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    ended: list[str] = []

    async def apply_ready(settings, conn, material, *, approve, **options):  # noqa: ANN001, ANN003, ANN202
        try:
            await approve(Filled(submit_selector="#send", summary="Acme"))
        finally:
            ended.append("browser closed")

    monkeypatch.setattr("jobbot.apply.session.apply_ready", apply_ready)
    client.post("/api/runs", json={"stages": ["apply_to_jobs", "check_replies"], "dry_run": False})
    settle(client, lambda t: t["decisions"])
    assert client.post("/api/task/stop").json()["stopping"]
    client.post("/api/task/stop")  # asking twice changes nothing
    task = settle(client)
    assert ended == ["browser closed"] and task["decisions"] == [] and task["error"] is None
    assert [s["stage"] for s in task["stages"]] == [
        "write_cover_letters",
        "apply_to_jobs",
    ]  # the replies were not read
    [run] = client.get("/api/runs").json()
    assert (run["outcome"], run["summary"]) == ("stopped", "Stopped by you")
    client.post("/api/runs", json={"stages": ["check_replies"]})  # and another can start
    assert settle(client)["stopping"] is False


@pytest.mark.parametrize(
    "off", [{"draft.cover_on_ready": False}, {"models.write_cover_letters.calls_a_day": 0}]
)
def test_marking_ready_writes_no_letter_when_that_is_off(client: TestClient, db, off: dict) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    body = {"name": "settings.yaml", "values": off}
    assert client.patch("/api/config/values", json=body).status_code == 200
    assert client.post("/api/review", json={"application_ids": [a], "decision": "ready"}).json()[0]["status"]
    assert client.get("/api/task").json() is None


def test_the_webapp_is_served_beside_the_api(client: TestClient) -> None:
    assert "<title>jobbot</title>" in client.get("/").text


def test_serve_needs_a_built_webapp(config_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    monkeypatch.setattr(server, "default_static", lambda: None)
    result = CliRunner().invoke(cli, ["serve", "--no-open"])
    assert result.exit_code == 1 and "npm run build" in result.output


def test_serve_says_when_the_port_is_taken(config_dir: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import socket

    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    monkeypatch.setattr(server, "default_static", lambda: config_dir)  # as if the webapp were built
    with socket.socket() as taken:
        taken.bind(("127.0.0.1", 0))
        taken.listen()
        port = taken.getsockname()[1]
        assert not server.port_free("127.0.0.1", port)
        settings = (config_dir / "settings.yaml").read_text().replace("port: 8420", f"port: {port}")
        (config_dir / "settings.yaml").write_text(settings)
        result = CliRunner().invoke(cli, ["serve", "--no-open"])
    assert result.exit_code == 1
    assert f"Port {port} is in use" in result.output and f"http://127.0.0.1:{port}" in result.output
    assert server.port_free("127.0.0.1", port)


def _moves(client: TestClient, app_id: int) -> list[str]:
    return client.get(f"/api/jobs/{app_id}").json()["moves"]


def test_the_dashboard_is_told_what_may_be_done(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    job = client.get(f"/api/jobs/{a}").json()
    assert (job["moves"], job["undo"]) == (["ready", "skipped"], None)
    assert job["can_edit"] and job["can_redraft"]
    assert client.get("/api/jobs").json()["items"][0]["moves"] == ["ready", "skipped"]

    client.post("/api/review", json={"application_ids": [a], "decision": "skip"})
    job = client.get(f"/api/jobs/{a}").json()
    assert (job["moves"], job["undo"], job["can_edit"]) == ([], "drafted", False)

    client.post(f"/api/applications/{a}/restore")
    repo.transition(db, a, Status.READY, actor=Actor.HUMAN)
    client.post(f"/api/applications/{a}/outcome", json={"outcome": "submitted"})
    assert _moves(client, a) == ["replied", "interview", "rejected", "offer"]

    def card(lane: str) -> list[str]:
        lanes = {found["id"]: found["cards"] for found in client.get("/api/board").json()["lanes"]}
        return lanes[lane][0]["moves"]

    rounds = ["screening", "assessment", "interviews", "final"]
    assert card("applied") == ["replied", *rounds, "offer", "closed"]
    client.post(f"/api/applications/{a}/lane", json={"lane": "screening"})
    assert card("screening") == ["assessment", "interviews", "final", "offer", "closed"]
    client.post(f"/api/applications/{a}/lane", json={"lane": "offer"})
    assert card("offer") == []


def test_every_move_offered_on_the_board_is_accepted(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    repo.transition(db, a, Status.READY, actor=Actor.HUMAN)
    client.post(f"/api/applications/{a}/outcome", json={"outcome": "submitted"})
    repo.transition(db, a, Status.GHOSTED, actor=Actor.SYSTEM)
    lanes = {lane["id"]: lane["cards"] for lane in client.get("/api/board").json()["lanes"]}
    offered = lanes["closed"][0]["moves"]
    assert "replied" in offered and "offer" not in offered
    for lane in offered:
        assert client.post(f"/api/applications/{a}/lane", json={"lane": lane}).status_code == 200, lane
        assert client.post(f"/api/applications/{a}/undo").json()["status"] == "ghosted"


def test_one_whose_form_is_open_is_left_alone_until_the_run_is_over(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    repo.transition(db, a, Status.READY, actor=Actor.SYSTEM)
    repo.start_filling(db, a)
    release = threading.Event()

    async def filling(task) -> None:  # noqa: ANN001
        while not release.is_set():
            await asyncio.sleep(0.01)

    client.app.state.tasks.start("apply", "apply", filling)  # type: ignore[attr-defined]
    try:
        assert _moves(client, a) == []
        detail = client.get(f"/api/jobs/{a}").json()
        assert detail["filling"] and not detail["can_edit"] and not detail["can_redraft"]
        [moved] = client.post("/api/review", json={"application_ids": [a], "decision": "skip"}).json()
        assert "form open" in moved["error"]
        by_hand = client.post(f"/api/applications/{a}/outcome", json={"outcome": "submitted"})
        assert by_hand.status_code == 409
        with pytest.raises(InvalidTransition, match="form open"):  # nor from the terminal meanwhile
            repo.transition(db, a, Status.SKIPPED, actor=Actor.HUMAN)
    finally:
        release.set()
    settle(client)
    # The run is gone and left it there: now the person decides.
    assert _moves(client, a) == ["drafted", "submitted", "skipped"]
    client.post("/api/review", json={"application_ids": [a], "decision": "skip"})
    assert repo.get_application(db, a).status == Status.SKIPPED  # type: ignore[union-attr]


def test_a_run_from_the_terminal_holds_its_form_too(client: TestClient, db) -> None:  # noqa: ANN001
    a = add(db, 1, 90)
    repo.transition(db, a, Status.READY, actor=Actor.SYSTEM)
    repo.start_filling(db, a)
    log = RunLog.start(db, "apply", "apply", "cli")
    assert _moves(client, a) == []
    log.finish()
    assert _moves(client, a) == ["drafted", "submitted", "skipped"]
    RunLog.start(db, "apply", "apply", "dashboard")  # left unfinished by a server that was closed
    assert _moves(client, a) == ["drafted", "submitted", "skipped"]


@pytest.mark.parametrize("stopped", [False, True])
def test_letters_asked_for_during_a_run_are_written_after_it(
    client: TestClient,
    db,  # noqa: ANN001
    monkeypatch: pytest.MonkeyPatch,
    stopped: bool,
) -> None:
    started: list[tuple[list[str], list[int] | None]] = []

    def stages_work(settings, names, *, only=None, config_dir=None):  # noqa: ANN001, ANN202
        async def work(task) -> None:  # noqa: ANN001
            started.append((names, only))
            conn = connect(settings.data.db, migrate=False)
            for app in repo.pending(conn, repo.Stage.WRITE_COVER_LETTERS):
                repo.update_application(conn, app.id, cover_path=Path("/tmp/cover.pdf"))
            conn.close()

        return work

    monkeypatch.setattr(server, "_stages_work", stages_work)
    release = threading.Event()

    async def busy(task) -> None:  # noqa: ANN001
        while not release.is_set():
            await asyncio.sleep(0.01)

    tasks = client.app.state.tasks  # type: ignore[attr-defined]
    running = tasks.start("run", "find jobs", busy)
    for app_id in (add(db, 1, 90), add(db, 2, 80)):
        client.post("/api/review", json={"application_ids": [app_id], "decision": "ready"})
    assert started == []  # one run at a time
    running.stop() if stopped else release.set()
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and (
        running.state.running or tasks.current.state.running or tasks._after
    ):
        time.sleep(0.01)
    # Once for both. Stopped by the person, nothing starts by itself.
    assert started == ([] if stopped else [(["write_cover_letters"], None)])


def test_one_that_is_not_a_match_can_get_a_cv_anyway(
    client: TestClient,
    db,  # noqa: ANN001
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    started: list[tuple[list[str], list[int] | None]] = []

    def stages_work(settings, names, *, only=None, config_dir=None):  # noqa: ANN001, ANN202
        async def work(task) -> None:  # noqa: ANN001
            started.append((names, only))

        return work

    monkeypatch.setattr(server, "_stages_work", stages_work)
    a = add(db, 1, 20, drafted=False)
    repo.transition(db, a, Status.GATED_OUT, actor=Actor.SYSTEM, note="too junior")
    assert _moves(client, a) == ["scored"]
    [moved] = client.post("/api/review", json={"application_ids": [a], "decision": "rescue"}).json()
    assert moved["status"] == "scored"
    settle(client)
    assert started == [(["tailor_cvs", "write_cover_letters"], [a])]
    assert _moves(client, a) == ["skipped"]


def test_sent_applications_are_listed_furthest_along_first(client: TestClient, db) -> None:  # noqa: ANN001
    ids = [add(db, n, 80) for n in range(1, 6)]
    for app_id in ids:
        repo.transition(db, app_id, Status.READY, actor=Actor.HUMAN)
        repo.transition(db, app_id, Status.SUBMITTED, actor=Actor.HUMAN)
    waiting, rejected, interview, silent, offer = ids
    client.post(f"/api/applications/{rejected}/outcome", json={"outcome": "rejected"})
    client.post(f"/api/applications/{interview}/lane", json={"lane": "screening"})
    repo.transition(db, silent, Status.GHOSTED, actor=Actor.SYSTEM)
    client.post(f"/api/applications/{offer}/outcome", json={"outcome": "offer"})
    items = client.get("/api/jobs?sort=progress").json()["items"]
    assert [job["application_id"] for job in items] == [offer, interview, waiting, silent, rejected]
    assert items[1]["round"] == "screening" and all(job["submitted_at"] for job in items)
