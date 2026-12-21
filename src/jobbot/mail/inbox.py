"""What the dashboard does with classified emails: list them, confirm one, dismiss one, undo a change."""

from __future__ import annotations

import sqlite3
from typing import Any

from jobbot.db import repo
from jobbot.domain.models import Actor
from jobbot.mail.sync import TARGET, apply_route

_SELECT = """SELECT m.*, j.company, j.title, a.status AS app_status FROM mail_messages m
             LEFT JOIN applications a ON a.id = m.application_id LEFT JOIN jobs j ON j.id = a.job_id"""


def messages(conn: sqlite3.Connection, states: tuple[str, ...], limit: int = 50) -> list[dict[str, Any]]:
    rows = conn.execute(
        f"{_SELECT} WHERE m.state IN ({','.join('?' * len(states))}) ORDER BY m.received_at DESC LIMIT ?",
        [*states, limit],
    )
    return [dict(row) for row in rows]


def _get(conn: sqlite3.Connection, mail_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM mail_messages WHERE id = ?", (mail_id,)).fetchone()
    if row is None:
        raise KeyError(mail_id)
    return row


def confirm(conn: sqlite3.Connection, mail_id: int, app_id: int, stage: str) -> str:
    """The person says which application the email is about and what it means."""
    _get(conn, mail_id)
    if stage not in TARGET and stage != "no_change":
        raise ValueError(f"unknown stage {stage!r}")
    if repo.get_application(conn, app_id) is None:
        raise KeyError(app_id)
    if stage == "no_change":
        conn.execute(
            "UPDATE mail_messages SET application_id = ?, state = 'matched' WHERE id = ?", (app_id, mail_id)
        )
        return "matched"
    return apply_route(conn, mail_id, app_id, stage, actor=Actor.HUMAN)


def dismiss(conn: sqlite3.Connection, mail_id: int) -> None:
    _get(conn, mail_id)
    conn.execute("UPDATE mail_messages SET state = 'dismissed' WHERE id = ?", (mail_id,))


def undo(conn: sqlite3.Connection, mail_id: int) -> None:
    """Take back the status change an email made; the email goes back to the person to decide."""
    row = _get(conn, mail_id)
    if row["state"] != "changed" or row["event_id"] is None:
        raise ValueError("this email changed nothing")
    note = f"undone: email {row['subject']}"[:300]
    repo.undo(conn, row["application_id"], event_id=row["event_id"], note=note)
    conn.execute("UPDATE mail_messages SET state = 'pending', event_id = NULL WHERE id = ?", (mail_id,))
