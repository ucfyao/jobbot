"""What stops a model call before it is made, and the record of each one that was.

A call may be made at most `models.<call>.calls_a_day` times a day (the quota_ledger table), whichever
program makes it; failed ones count too. A program whose subscription limit is reached is stopped until it
resets (the provider_limits table), or until tomorrow when nobody says when that is. The calls that go
to the other program go on.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable, Sequence
from datetime import UTC, datetime, time, timedelta

from jobbot.db import repo, usage
from jobbot.db.connect import transaction
from jobbot.domain.stages import title
from jobbot.llm.usage import Attempt, LimitWindow

FULL = 100


class QuotaExceeded(RuntimeError):
    """No call now: it was made as often as it may be today, or its program is at the subscription limit."""


def back_at(until: datetime, now: datetime) -> str:
    """ "16:20", with the day when that is not today."""
    there, here = until.astimezone(), now.astimezone()
    clock = f"{there:%H:%M}"
    return clock if there.date() == here.date() else f"{there:%a} {there.day} {there:%b} {clock}"


class QuotaGuard:
    def __init__(
        self,
        conn: sqlite3.Connection,
        daily_calls: dict[str, int],
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        self.conn = conn
        self.daily_calls = daily_calls
        self.now = now

    @property
    def day(self) -> str:
        return self.now().astimezone().date().isoformat()

    def remaining(self, call: str) -> int | None:
        """Calls left today for `call`; None means no cap is configured."""
        cap = self.daily_calls.get(call)
        if cap is None:
            return None
        return max(cap - repo.quota_used(self.conn, self.day, call)["calls"], 0)

    def check(self, call: str, provider: str) -> None:
        now = self.now()
        if until := usage.stopped_until(self.conn, provider, now):
            raise QuotaExceeded(f"{provider.capitalize()} limit reached, back at {back_at(until, now)}")
        left = self.remaining(call)
        if left is not None and left <= 0:
            raise QuotaExceeded(f"daily cap of {self.daily_calls[call]} calls reached ({title(call)})")

    def record(
        self,
        call: str,
        provider: str,
        attempt: Attempt | None = None,
        *,
        model: str | None = None,
        application_id: int | None = None,
    ) -> None:
        done = attempt or Attempt()
        now, limit = self.now(), done.outcome == "limit"
        with transaction(self.conn):
            turns = done.usage.turns or 0
            repo.quota_add(self.conn, self.day, call, provider, turns=turns, limit_hit=limit)
            usage.add_call(self.conn, now, call, provider, model, application_id, done)
            usage.save_windows(self.conn, provider, done.windows, now)
            if limit:
                usage.stop(self.conn, provider, self._reset(provider, done.resets_at), now)

    def _reset(self, provider: str, said: datetime | None = None) -> datetime:
        """When the limit is over: as the CLI said, else as the windows that are full say, else tomorrow."""
        now = self.now()
        if said and said > now:
            return said
        full = [w.resets_at for w, _ in usage.windows(self.conn, provider) if w.used_percent >= FULL]
        if later := [at for at in full if at and at > now]:
            return max(later)
        return datetime.combine(now.astimezone().date() + timedelta(days=1), time()).astimezone()

    def learn(self, provider: str, windows: Sequence[LimitWindow]) -> None:
        """Take in what the program says of its limits when asked. One that is stopped goes on when none is
        used up any more, or at the time they now give."""
        if not windows:
            return
        now = self.now()
        with transaction(self.conn):
            usage.save_windows(self.conn, provider, windows, now)
            if usage.stopped_until(self.conn, provider, now) is None:
                return
            if any(window.used_percent >= FULL for window in windows):
                usage.stop(self.conn, provider, self._reset(provider), now)
            else:
                usage.go_on(self.conn, provider)
