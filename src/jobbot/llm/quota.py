"""Daily subscription budget per stage, kept in the quota_ledger table.

A stage may make at most `stages.<stage>.calls_a_day` CLI calls a day. Once any call hits the
subscription's usage limit, every stage stops for the rest of the day.
"""

from __future__ import annotations

import sqlite3
from datetime import date

from jobbot.db import repo


class QuotaExceeded(RuntimeError):
    """No more calls today for this stage (its cap, or the subscription limit was hit)."""


class QuotaGuard:
    def __init__(
        self, conn: sqlite3.Connection, daily_calls: dict[str, int], today: date | None = None
    ) -> None:
        self.conn = conn
        self.daily_calls = daily_calls
        self._today = today

    @property
    def day(self) -> str:
        return (self._today or date.today()).isoformat()

    def remaining(self, stage: str) -> int | None:
        """Calls left today for `stage`; None means no cap is configured."""
        cap = self.daily_calls.get(stage)
        if cap is None:
            return None
        return max(cap - repo.quota_used(self.conn, self.day, stage)["calls"], 0)

    def check(self, stage: str) -> None:
        if repo.quota_used(self.conn, self.day)["limit_hit"]:
            raise QuotaExceeded("the subscription usage limit was reached today; all stages are paused")
        left = self.remaining(stage)
        if left is not None and left <= 0:
            raise QuotaExceeded(f"daily cap of {self.daily_calls[stage]} calls for '{stage}' reached")

    def record(self, stage: str, provider: str, *, turns: int = 0, limit_hit: bool = False) -> None:
        repo.quota_add(self.conn, self.day, stage, provider, calls=1, turns=turns, limit_hit=limit_hit)
