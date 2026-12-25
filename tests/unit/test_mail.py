from __future__ import annotations

import base64
import json
import sqlite3
import sys
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot.cli import app as cli
from jobbot.db import repo
from jobbot.db.connect import connect
from jobbot.domain.models import Actor, Status
from jobbot.llm.quota import QuotaExceeded
from jobbot.mail import gmail, inbox
from jobbot.mail.gmail import Message
from jobbot.mail.sync import Route, query, sync
from jobbot.server import app as server
from jobbot.settings import MailSettings, load_settings
from tests.unit.test_run_and_track import application, sent, status

CLIENT_JSON = json.dumps({"installed": {"client_id": "id.apps.googleusercontent.com", "client_secret": "s"}})


def email(gmail_id: str, subject: str, sender: str = "Talent <jobs@company1.com>") -> Message:
    return Message(
        gmail_id, "t" + gmail_id, sender, subject, subject.lower(), "2026-12-18T09:00:00+11:00", "Hi."
    )


class FakeGmail:
    def __init__(self, *messages: Message) -> None:
        self.messages = {m.id: m for m in messages}
        self.read: list[str] = []

    async def search(self, q: str, limit: int) -> list[str]:
        assert q.startswith("newer_than:")
        return list(reversed(self.messages))[:limit]  # newest first, as Gmail answers

    async def message(self, gmail_id: str) -> Message:
        self.read.append(gmail_id)
        return self.messages[gmail_id]


class FakeLLM:
    """Routes each email by its subject; counts calls."""

    def __init__(self, routes: dict[str, Route], limit: int | None = None) -> None:
        self.routes = routes
        self.limit = limit
        self.calls = 0

    async def complete(self, stage: str, prompt: str, schema: type, *, use_cache: bool = True) -> Route:
        assert stage == "read_replies" and not use_cache
        if self.limit is not None and self.calls >= self.limit:
            raise QuotaExceeded("daily cap of 1 calls for 'read_replies' reached")
        self.calls += 1
        subject = prompt.split("Subject: ", 1)[1].split("\n", 1)[0]
        return self.routes[subject]


async def run_sync(conn: sqlite3.Connection, box: FakeGmail, llm: FakeLLM, **cfg: int):  # noqa: ANN201
    return await sync(conn, box, llm, MailSettings(**cfg))  # type: ignore[arg-type]


def mail_state(conn: sqlite3.Connection, gmail_id: str) -> str:
    return conn.execute("SELECT state FROM mail_messages WHERE gmail_id = ?", (gmail_id,)).fetchone()[0]


# ── reading Gmail ────────────────────────────────────────────────────────────


def test_the_query_narrows_the_inbox_to_recruiting_mail() -> None:
    q = query(30)
    assert q.startswith("newer_than:30d ")
    assert 'subject:"regret to inform"' in q and 'from:"@seek.com.au"' in q
    assert '-subject:"job alert"' in q


def test_body_text_prefers_plain_and_falls_back_to_html() -> None:
    def part(mime: str, text: str) -> dict:
        return {
            "mimeType": mime,
            "body": {"data": base64.urlsafe_b64encode(text.encode()).decode().rstrip("=")},
        }

    both = {
        "mimeType": "multipart/alternative",
        "parts": [part("text/html", "<b>x</b>"), part("text/plain", "Plain")],
    }
    assert gmail.body_text(both) == "Plain"
    assert gmail.body_text({"parts": [part("text/html", "<p>We regret</p>")]}) == "We regret"


def test_a_client_file_must_hold_an_id_and_secret(tmp_path: Path) -> None:
    with pytest.raises(gmail.GmailError):
        gmail.save_client(tmp_path, '{"web": {}}')
    assert gmail.save_client(tmp_path, CLIENT_JSON).client_id.startswith("id.")
    if sys.platform != "win32":  # Windows keeps access in ACLs, not mode bits
        assert (tmp_path / gmail.CLIENT_FILE).stat().st_mode & 0o777 == 0o600


async def test_a_dropped_grant_asks_to_connect_again(tmp_path: Path) -> None:
    (tmp_path / gmail.TOKEN_FILE).write_text(json.dumps({"refresh_token": "r", "expires_at": 0}))

    def answer(request: httpx.Request) -> httpx.Response:
        assert request.url == gmail.TOKEN_URI
        return httpx.Response(400, json={"error": "invalid_grant"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        box = gmail.Gmail(gmail.parse_client(CLIENT_JSON), tmp_path, http)
        with pytest.raises(gmail.NotConnected, match="connect it again"):
            await box.search("x", 1)


async def test_an_expired_access_token_is_refreshed_and_kept(tmp_path: Path) -> None:
    (tmp_path / gmail.TOKEN_FILE).write_text(json.dumps({"refresh_token": "r", "expires_at": 0}))

    def answer(request: httpx.Request) -> httpx.Response:
        if request.url == gmail.TOKEN_URI:
            return httpx.Response(200, json={"access_token": "fresh", "expires_in": 3600})
        assert request.headers["Authorization"] == "Bearer fresh"
        return httpx.Response(200, json={"messages": [{"id": "a"}, {"id": "b"}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(answer)) as http:
        box = gmail.Gmail(gmail.parse_client(CLIENT_JSON), tmp_path, http)
        assert await box.search("x", 5) == ["a", "b"]
    assert json.loads((tmp_path / gmail.TOKEN_FILE).read_text())["access_token"] == "fresh"


# ── routing emails ───────────────────────────────────────────────────────────


async def test_a_sure_email_moves_its_application_and_is_never_read_again(conn: sqlite3.Connection) -> None:
    app_id = sent(conn, 1, days_ago=10)
    other = sent(conn, 2, days_ago=10)
    conn.execute("UPDATE applications SET updated_at = '2026-01-01' WHERE id = ?", (other,))  # listed 2nd
    box = FakeGmail(
        email("1", "Your application"),
        email("2", "Interview?"),
        email("3", "Newsletter"),
        email("4", "Received"),
    )
    llm = FakeLLM(
        {
            "Your application": Route(relevant=True, match=2, stage="rejected", confidence=97),
            "Interview?": Route(relevant=True, match=1, stage="interview", confidence=70),
            "Newsletter": Route(relevant=False),
            "Received": Route(relevant=True, match=1, stage="no_change", confidence=90),
        }
    )
    report = await run_sync(conn, box, llm)

    assert report.read == 4 and report.pending == 1
    assert report.changed == ["Company 2: rejected"]
    assert status(conn, other) == Status.REJECTED and status(conn, app_id) == Status.SUBMITTED
    assert repo.events_for(conn, other)[-1].note.startswith("email from Talent")
    assert [mail_state(conn, i) for i in "1234"] == ["changed", "pending", "ignored", "matched"]

    again = await run_sync(conn, box, llm)
    assert again.read == 0 and llm.calls == 4


async def test_an_email_the_state_machine_refuses_waits_for_the_person(conn: sqlite3.Connection) -> None:
    app_id = sent(conn, 1, days_ago=3)
    repo.transition(conn, app_id, Status.REJECTED, actor=Actor.HUMAN)
    box = FakeGmail(email("1", "Next steps"))
    llm = FakeLLM({"Next steps": Route(relevant=True, match=1, stage="interview", confidence=99)})
    report = await run_sync(conn, box, llm)
    assert report.changed == [] and report.pending == 1
    assert status(conn, app_id) == Status.REJECTED and mail_state(conn, "1") == "pending"


async def test_the_daily_cap_stops_reading_and_leaves_the_rest_for_later(conn: sqlite3.Connection) -> None:
    sent(conn, 1, days_ago=3)
    box = FakeGmail(email("1", "A"), email("2", "B"))
    llm = FakeLLM({"A": Route(relevant=False), "B": Route(relevant=False)}, limit=1)
    report = await run_sync(conn, box, llm)
    assert "daily cap" in report.stopped
    assert conn.execute("SELECT COUNT(*) FROM mail_messages").fetchone()[0] == 1  # B is read next time


# ── the person's side ────────────────────────────────────────────────────────


async def test_undo_restores_the_status_and_returns_the_email_to_the_person(conn: sqlite3.Connection) -> None:
    app_id = sent(conn, 1, days_ago=3)
    box = FakeGmail(email("1", "Sorry"))
    await run_sync(
        conn, box, FakeLLM({"Sorry": Route(relevant=True, match=1, stage="rejected", confidence=99)})
    )
    mail_id = conn.execute("SELECT id FROM mail_messages").fetchone()[0]
    assert status(conn, app_id) == Status.REJECTED

    inbox.undo(conn, mail_id)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.SUBMITTED and app.outcome is None
    assert app.submitted_at is not None
    assert mail_state(conn, "1") == "pending"
    with pytest.raises(ValueError, match="changed nothing"):
        inbox.undo(conn, mail_id)

    assert inbox.confirm(conn, mail_id, app_id, "interview") == "changed"
    assert status(conn, app_id) == Status.INTERVIEW
    repo.transition(conn, app_id, Status.OFFER, actor=Actor.HUMAN)
    with pytest.raises(ValueError, match="moved on"):
        inbox.undo(conn, mail_id)


def test_an_application_sent_by_hand_is_marked_sent_by_its_receipt(conn: sqlite3.Connection) -> None:
    app_id = application(conn, 1)
    for target in (Status.SCORED, Status.DRAFTED):
        repo.transition(conn, app_id, target, actor=Actor.SYSTEM)
    repo.update_application(conn, app_id, cv_path=Path("/tmp/cv.pdf"))
    repo.transition(conn, app_id, Status.READY, actor=Actor.SYSTEM)
    conn.execute(
        """INSERT INTO mail_messages (gmail_id, received_at, relevant, state, created_at)
           VALUES ('r', '2026-12-18', 1, 'pending', '2026-12-18')"""
    )
    inbox.confirm(conn, 1, app_id, "applied")
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.SUBMITTED and app.submitted_at is not None
    inbox.undo(conn, 1)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.READY and app.submitted_at is None


# ── dashboard ────────────────────────────────────────────────────────────────


@pytest.fixture
def client(config_dir: Path) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    with TestClient(server.create_app(load_settings(), None)) as test_client:
        yield test_client


def test_the_dashboard_sets_gmail_up_and_handles_emails(client: TestClient, config_dir: Path) -> None:
    view = client.get("/api/mail").json()
    assert view["account"] == {"client": False, "connected": False, "email": ""}
    assert client.post("/api/mail/connect").status_code == 422  # no client yet
    assert client.put("/api/mail/client", json={"json_text": "{}"}).status_code == 422
    assert client.put("/api/mail/client", json={"json_text": CLIENT_JSON}).json()["account"]["client"] is True

    settings = load_settings()
    conn = connect(settings.data.db)
    app_id = sent(conn, 1, days_ago=2)
    for gmail_id in ("p", "q"):
        conn.execute(
            """INSERT INTO mail_messages (gmail_id, sender, subject, received_at, relevant, stage, confidence,
                   application_id, state, created_at)
               VALUES (?, 'Talent', 'Interview', '2026-12-18', 1, 'interview', 70, ?, 'pending',
                   '2026-12-18')""",
            (gmail_id, app_id),
        )
    conn.close()

    pending = client.get("/api/mail").json()["pending"]
    assert [(m["company"], m["stage"]) for m in pending] == [("Company 1", "interview")] * 2
    first, second = (m["id"] for m in pending)
    view = client.post(
        f"/api/mail/{first}/confirm", json={"application_id": app_id, "stage": "interview"}
    ).json()
    assert [m["state"] for m in view["recent"]] == ["changed"] and len(view["pending"]) == 1
    assert client.post(f"/api/mail/{second}/dismiss").json()["pending"] == []
    assert client.post(f"/api/mail/{second}/undo").status_code == 409
    assert client.post(f"/api/mail/{first}/undo").json()["pending"][0]["id"] == first
    assert client.post("/api/mail/999/dismiss").status_code == 404
    assert {i["id"]: i for i in client.get("/api/setup").json()["items"]}["gmail"]["done"] is False
