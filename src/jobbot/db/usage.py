"""Model calls and subscription limits: the tables model_calls and provider_limits."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable
from datetime import UTC, datetime

from jobbot.llm.usage import Attempt, LimitWindow

STOPPED = 0  # the `minutes` of the row that says until when a provider is stopped


def _stamp(at: datetime) -> str:
    return at.astimezone(UTC).isoformat(timespec="seconds")


def _time(text: str | None) -> datetime | None:
    return datetime.fromisoformat(text) if text else None


def add_call(
    conn: sqlite3.Connection,
    at: datetime,
    stage: str,
    provider: str,
    model: str | None,
    application_id: int | None,
    attempt: Attempt,
) -> None:
    used = attempt.usage
    conn.execute(
        """INSERT INTO model_calls (at, stage, provider, model, application_id, outcome, input_tokens,
           cached_tokens, output_tokens, turns, seconds, error)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            _stamp(at),
            stage,
            provider,
            model,
            application_id,
            attempt.outcome,
            used.input_tokens,
            used.cached_tokens,
            used.output_tokens,
            used.turns,
            round(attempt.seconds, 1),
            attempt.error,
        ),
    )


def recent_calls(conn: sqlite3.Connection, limit: int = 50) -> list[sqlite3.Row]:
    return conn.execute("SELECT * FROM model_calls ORDER BY id DESC LIMIT ?", (limit,)).fetchall()


def calls_since(conn: sqlite3.Connection, since: datetime) -> list[tuple[datetime, str, int]]:
    """(when, provider, all its tokens) of each call."""
    rows = conn.execute(
        """SELECT at, provider,
           COALESCE(input_tokens, 0) + COALESCE(cached_tokens, 0) + COALESCE(output_tokens, 0)
           FROM model_calls WHERE at >= ?""",
        (_stamp(since),),
    )
    return [(datetime.fromisoformat(at), provider, tokens) for at, provider, tokens in rows]


def save_windows(
    conn: sqlite3.Connection, provider: str, windows: Iterable[LimitWindow], read_at: datetime
) -> None:
    for window in windows:
        _save(conn, provider, window.minutes, window.used_percent, window.resets_at, read_at)


def _save(
    conn: sqlite3.Connection,
    provider: str,
    minutes: int,
    used: float,
    resets_at: datetime | None,
    read_at: datetime,
) -> None:
    conn.execute(
        "INSERT OR REPLACE INTO provider_limits (provider, minutes, used_percent, resets_at, read_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (provider, minutes, used, _stamp(resets_at) if resets_at else None, _stamp(read_at)),
    )


def windows(conn: sqlite3.Connection, provider: str) -> list[tuple[LimitWindow, datetime]]:
    """What is known of the provider's limits, the shortest window first, and when it was read."""
    rows = conn.execute(
        "SELECT * FROM provider_limits WHERE provider = ? AND minutes > ? ORDER BY minutes",
        (provider, STOPPED),
    )
    return [
        (
            LimitWindow(r["minutes"], r["used_percent"], _time(r["resets_at"])),
            datetime.fromisoformat(r["read_at"]),
        )
        for r in rows
    ]


def stop(conn: sqlite3.Connection, provider: str, until: datetime, at: datetime) -> None:
    _save(conn, provider, STOPPED, 100, until, at)


def go_on(conn: sqlite3.Connection, provider: str) -> None:
    conn.execute("DELETE FROM provider_limits WHERE provider = ? AND minutes = ?", (provider, STOPPED))


def stopped_until(conn: sqlite3.Connection, provider: str, at: datetime) -> datetime | None:
    """When the provider may be called again; None when it may be now."""
    row = conn.execute(
        "SELECT resets_at FROM provider_limits WHERE provider = ? AND minutes = ?", (provider, STOPPED)
    ).fetchone()
    until = _time(row["resets_at"]) if row else None
    return until if until and until > at else None
