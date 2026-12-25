"""The Models and limits page: subscription limits, calls and tokens (GET /api/usage)."""

from __future__ import annotations

import sqlite3
from collections import Counter
from datetime import UTC, datetime, time, timedelta
from typing import get_args

from jobbot.db import repo, usage
from jobbot.llm.cli_base import installed
from jobbot.server.contracts import ModelCall, ProgramUsage, Stopped, UsageDay, UsageView, UsageWindow
from jobbot.settings import ProviderName, Settings

DAYS = 14
PROGRAMS: tuple[str, ...] = get_args(ProviderName)


def stopped(conn: sqlite3.Connection) -> list[Stopped]:
    """The programs at their subscription limit now."""
    now = datetime.now(UTC)
    found = [(name, usage.stopped_until(conn, name, now)) for name in PROGRAMS]
    return [Stopped(program=name, until=until) for name, until in found if until]


def usage_view(settings: Settings, conn: sqlite3.Connection) -> UsageView:
    now = datetime.now(UTC)
    bins = {"claude": settings.providers.claude_bin, "codex": settings.providers.codex_bin}
    today = now.astimezone().date()
    calls = repo.calls_by_stage(conn, today.isoformat())
    return UsageView(
        programs=[_program(conn, name, installed(name, bins[name]), now) for name in PROGRAMS],
        calls_today={stage: n for stage, (n, _) in calls.items()},
        days=_days(conn, now),
        recent=[_call(row) for row in usage.recent_calls(conn)],
    )


def _program(conn: sqlite3.Connection, name: str, there: bool, now: datetime) -> ProgramUsage:
    known = usage.windows(conn, name)
    return ProgramUsage(
        id=name,
        installed=there,
        windows=[
            UsageWindow(minutes=w.minutes, used_percent=None, resets_at=None)
            if w.resets_at and w.resets_at <= now
            else UsageWindow(minutes=w.minutes, used_percent=w.used_percent, resets_at=w.resets_at)
            for w, _ in known
        ],
        read_at=max((read_at for _, read_at in known), default=None),
        stopped_until=usage.stopped_until(conn, name, now),
    )


def _days(conn: sqlite3.Connection, now: datetime) -> list[UsageDay]:
    """A day is the person's own, as for the calls a day."""
    first = now.astimezone().date() - timedelta(days=DAYS - 1)
    days = [(first + timedelta(days=n)).isoformat() for n in range(DAYS)]
    calls: dict[str, Counter[str]] = {day: Counter() for day in days}
    tokens: dict[str, Counter[str]] = {day: Counter() for day in days}
    found = usage.calls_since(conn, datetime.combine(first, time()).astimezone())
    for at, provider, used in found:
        day = at.astimezone().date().isoformat()
        if day in calls:
            calls[day][provider] += 1
            tokens[day][provider] += used
    return [UsageDay(day=d, calls=dict(calls[d]), tokens=dict(tokens[d])) for d in days] if found else []


def _call(row: sqlite3.Row) -> ModelCall:
    fresh, cached = row["input_tokens"], row["cached_tokens"]
    return ModelCall(
        id=row["id"],
        at=row["at"],
        stage=row["stage"],
        provider=row["provider"],
        model=row["model"],
        outcome=row["outcome"],
        input_tokens=None if fresh is None and cached is None else (fresh or 0) + (cached or 0),
        output_tokens=row["output_tokens"],
        seconds=row["seconds"],
        error=row["error"],
    )
