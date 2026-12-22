"""The interview board: sent applications in lanes, from applied to offer or closed.

A lane is the application's status, except while it is `interview`, where `applications.round` says
which round. Moving to another lane is a status change through `track.record`, so the state machine
still decides what may happen; a move between interview rounds only changes the round.
"""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from typing import Literal, cast

from jobbot.db import repo
from jobbot.domain.models import Actor, Status
from jobbot.domain.state import allowed
from jobbot.pipeline.track import record

Lane = Literal["applied", "replied", "screening", "assessment", "interviews", "final", "offer", "closed"]

LANES: dict[Lane, str] = {
    "applied": "Applied",
    "replied": "Replied",
    "screening": "Screening",
    "assessment": "Assessment",
    "interviews": "Interviews",
    "final": "Final round",
    "offer": "Offer",
    "closed": "Closed",
}
ROUNDS: tuple[Lane, ...] = ("screening", "assessment", "interviews", "final")
STATUS_LANE: dict[Status, Lane] = {
    Status.SUBMITTED: "applied",
    Status.REPLIED: "replied",
    Status.OFFER: "offer",
    Status.REJECTED: "closed",
    Status.GHOSTED: "closed",
}


def lane_of(status: Status, round_: str | None) -> Lane | None:
    """Where an application sits on the board, or None when it has not been sent."""
    if status == Status.INTERVIEW:
        # An interview recorded from an email or the outcome menu has no round yet.
        return cast(Lane, round_) if round_ in ROUNDS else "interviews"
    return STATUS_LANE.get(status)


def lanes_from(status: Status, round_: str | None) -> list[Lane]:
    """The lanes the person may move an application to: where the state machine lets its status go, and
    between interview rounds."""
    here = lane_of(status, round_)
    goes = {lane: s for s, lane in STATUS_LANE.items() if s != Status.GHOSTED}
    goes |= dict.fromkeys(ROUNDS, Status.INTERVIEW)
    rounds = status == Status.INTERVIEW
    return [
        lane
        for lane in LANES
        if lane != here and (allowed(status, goes[lane], Actor.HUMAN) or (rounds and lane in ROUNDS))
    ]


def move(conn: sqlite3.Connection, app_id: int, lane: Lane) -> Status:
    """Put an application in `lane`. Raises KeyError for an unknown application and InvalidTransition
    when its status may not go there (a rejected application cannot come back, say)."""
    app = repo.get_application(conn, app_id)
    if app is None:
        raise KeyError(app_id)
    if lane_of(app.status, app.round) == lane:
        return app.status
    if lane in ROUNDS:
        if app.status != Status.INTERVIEW:
            record(conn, app_id, "interview", LANES[lane])
        repo.set_round(conn, app_id, lane, note=None if app.status != Status.INTERVIEW else LANES[lane])
        return Status.INTERVIEW
    if lane == "closed" and app.status == Status.GHOSTED:
        return app.status
    outcome = {"applied": "submitted", "replied": "replied", "offer": "offer", "closed": "rejected"}[lane]
    return record(conn, app_id, outcome, f"moved to {LANES[lane]}")


def cards(conn: sqlite3.Connection) -> dict[Lane, list[dict[str, object]]]:
    """Every sent application by lane, the longest waiting first, with its latest note."""
    rows = conn.execute(
        """SELECT a.id, a.status, a.round, a.submitted_at, j.company, j.title, j.location,
                  (SELECT text FROM notes WHERE application_id = a.id ORDER BY id DESC LIMIT 1) AS last_note
           FROM applications a JOIN jobs j ON j.id = a.job_id
           WHERE a.status IN ('submitted', 'replied', 'interview', 'offer', 'rejected', 'ghosted')
           ORDER BY a.submitted_at, a.id"""
    )
    today = datetime.now(UTC)
    board: dict[Lane, list[dict[str, object]]] = {lane: [] for lane in LANES}
    for row in rows:
        lane = lane_of(Status(row["status"]), row["round"])
        if lane is None:
            continue
        sent = datetime.fromisoformat(row["submitted_at"]) if row["submitted_at"] else None
        board[lane].append(
            {
                "application_id": row["id"],
                "status": row["status"],
                "company": row["company"],
                "title": row["title"],
                "location": row["location"],
                "days": (today - sent).days if sent else None,
                "last_note": row["last_note"],
                "moves": lanes_from(Status(row["status"]), row["round"]),
            }
        )
    return board
