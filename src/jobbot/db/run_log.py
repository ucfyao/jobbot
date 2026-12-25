# src/jobbot/db/run_log.py
"""Every run kept: one row in `runs`, its lines in `run_log` (design 2026-12-21 §3).

A `RunLog` is a progress reporter. It keeps the run's events in memory, for the dashboard's live view,
and writes each to the database as it comes, so a crash leaves what happened so far. It writes on the
connection it is given: callers should give it a connection of its own (not the pipeline's), so a
pipeline rollback cannot drop log rows. The item being worked on (`busy`) is kept as `current` only.
Datetimes passed in should be timezone-aware; a naive one is read as UTC.
"""

from __future__ import annotations

import json
import logging
import sqlite3
import threading
import time
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from jobbot.domain.stages import title
from jobbot.pipeline.progress import Event

log = logging.getLogger(__name__)

Trigger = Literal["dashboard", "cli", "schedule"]
KEEP_DAYS = 90
MAX_EVENTS = 2000
STALE = timedelta(hours=6)  # an unfinished run older than this was interrupted


def _iso(at: datetime) -> str:
    return at.astimezone(UTC).isoformat(timespec="seconds")


@dataclass
class StageProgress:
    stage: str
    state: Literal["running", "done", "failed"] = "running"
    done: int = 0
    total: int | None = None
    summary: str = ""
    errors: list[str] = field(default_factory=list)
    seconds: float = 0.0


class RunLog:
    def __init__(self, conn: sqlite3.Connection, run_id: int) -> None:
        self.conn = conn
        self.run_id = run_id
        self.events: list[Event] = []
        self.current: Event | None = None
        self.summary = ""  # set by the caller before finish(), when it has a better one than the last line
        self._stages: dict[str, StageProgress] = {}
        self._clock: dict[str, float] = {}
        self._stopped = False
        self._failed = False
        self._last_end: str | None = None  # text of the last stage end, for the default summary
        self._cap: Event | None = None  # the "log is full" warning, never a summary
        self._full = False
        self._lock = threading.Lock()

    @classmethod
    def start(
        cls, conn: sqlite3.Connection, kind: str, label: str, trigger: Trigger, *, now: datetime | None = None
    ) -> RunLog:
        now = now or datetime.now(UTC)
        conn.execute(
            "DELETE FROM runs WHERE COALESCE(finished_at, started_at) < ?",
            (_iso(now - timedelta(days=KEEP_DAYS)),),
        )
        cursor = conn.execute(
            "INSERT INTO runs (kind, label, trigger, started_at) VALUES (?, ?, ?, ?)",
            (kind, label, trigger, _iso(now)),
        )
        assert cursor.lastrowid is not None
        return cls(conn, cursor.lastrowid)

    @property
    def stages(self) -> list[StageProgress]:
        with self._lock:
            return [StageProgress(**asdict(s)) for s in self._stages.values()]

    def view(self, last: int = 200) -> tuple[list[StageProgress], list[Event], Event | None]:
        """What the dashboard shows while the run goes: stages, the latest events, the current item."""
        with self._lock:
            stages = [StageProgress(**asdict(s)) for s in self._stages.values()]
            return stages, self.events[-last:], self.current

    def __call__(self, event: Event) -> None:
        with self._lock:
            self._count(event)
            if event.result == "busy":
                self.current = event
                return
            if (
                event.kind == "item"
                and self.current
                and self.current.stage == event.stage
                and self.current.application_id == event.application_id
            ):
                self.current = None
            if len(self.events) >= MAX_EVENTS:
                if event.kind == "end":
                    self._save_stages()
                if self._full:
                    return
                self._full = True
                event = self._cap = Event(
                    event.stage, "item", "warn", "more events than the log keeps: the rest are not shown"
                )
            self.events.append(event)
            self._write(event)
            if event.kind == "end":
                self._save_stages()

    def _count(self, event: Event) -> None:
        stage = self._stages.get(event.stage)
        if event.kind == "start":
            if stage is None:
                self._stages[event.stage] = StageProgress(event.stage, total=event.total)
                self._clock[event.stage] = time.monotonic()
            elif event.total is not None:
                stage.total = event.total
        elif event.kind == "item" and stage is not None and event.result not in ("busy", "info"):
            stage.done += 1
        elif event.kind == "end":
            if stage is None:
                stage = self._stages[event.stage] = StageProgress(event.stage)
            stage.state = "failed" if event.result == "error" else "done"
            stage.summary = event.text
            stage.errors = list(event.errors)
            stage.seconds = round(time.monotonic() - self._clock.get(event.stage, time.monotonic()), 1)
            self._stopped = self._stopped or bool(event.stopped)
            self._failed = self._failed or event.result == "error"
            self._last_end = event.text
            if self.current and self.current.stage == event.stage:
                self.current = None

    def _write(self, event: Event) -> None:
        try:
            self.conn.execute(
                "INSERT INTO run_log (run_id, at, stage, kind, result, application_id, label, text)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    self.run_id,
                    _iso(event.at),
                    event.stage,
                    event.kind,
                    event.result,
                    event.application_id,
                    event.label,
                    event.text,
                ),
            )
        except sqlite3.Error as error:  # the run goes on; the dashboard still has it in memory
            log.warning("run %s: could not keep an event: %s", self.run_id, error)

    def _save_stages(self) -> None:
        try:
            self.conn.execute(
                "UPDATE runs SET stages_json = ? WHERE id = ?",
                (json.dumps([asdict(s) for s in self._stages.values()]), self.run_id),
            )
        except sqlite3.Error as error:
            log.warning("run %s: could not keep its stages: %s", self.run_id, error)

    def finish(
        self,
        *,
        error: str | None = None,
        summary: str | None = None,
        stopped: bool = False,
        now: datetime | None = None,
    ) -> None:
        with self._lock:
            self.current = None
            if stopped:  # by the person: what was done until then
                done = [f"{title(s.stage)} {s.done}" for s in self._stages.values() if s.done]
                summary = "Stopped by you" + (f" after {', '.join(done)}" if done else "")
            halted = stopped or self._stopped
            outcome = "error" if error or self._failed else "stopped" if halted else "ok"
            last = next((e for e in reversed(self.events) if e.kind != "start" and e is not self._cap), None)
            fallback = f"done: {self._last_end}" if self._last_end is not None else last.text if last else ""
            text = summary or self.summary or fallback
            self._save_stages()
            try:
                self.conn.execute(
                    "UPDATE runs SET finished_at = ?, outcome = ?, summary = ?, error = ? WHERE id = ?",
                    (_iso(now or datetime.now(UTC)), outcome, "" if error else text, error, self.run_id),
                )
            except sqlite3.Error as failure:
                log.warning("run %s: could not keep how it ended: %s", self.run_id, failure)


# ── Reading the history ─────────────────────────────────────────────────────


def _summary(row: sqlite3.Row, running: int | None, now: datetime) -> dict[str, Any]:
    outcome = row["outcome"]
    if outcome is None:
        if now.tzinfo is None:
            now = now.replace(tzinfo=UTC)
        fresh = datetime.fromisoformat(row["started_at"]) > now - STALE
        # Only the server starts dashboard runs, and it says which one is running now.
        live = row["id"] == running or (fresh and row["trigger"] != "dashboard")
        outcome = "running" if live else "interrupted"
    return {
        "id": row["id"],
        "kind": row["kind"],
        "label": row["label"],
        "trigger": row["trigger"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
        "outcome": outcome,
        "summary": row["summary"],
        "error": row["error"],
        "stages": json.loads(row["stages_json"]),
    }


def list_runs(
    conn: sqlite3.Connection,
    *,
    before: int | None = None,
    limit: int = 50,
    running: int | None = None,
    now: datetime | None = None,
) -> list[dict[str, Any]]:
    """Runs newest first; `before` pages on from a run id; `running` is the dashboard's current task."""
    rows = conn.execute(
        "SELECT * FROM runs WHERE (? IS NULL OR id < ?) ORDER BY id DESC LIMIT ?", (before, before, limit)
    ).fetchall()
    return [_summary(row, running, now or datetime.now(UTC)) for row in rows]


def get_run(
    conn: sqlite3.Connection, run_id: int, *, running: int | None = None, now: datetime | None = None
) -> dict[str, Any] | None:
    row = conn.execute("SELECT * FROM runs WHERE id = ?", (run_id,)).fetchone()
    if row is None:
        return None
    events = conn.execute(
        "SELECT at, stage, kind, result, application_id, label, text"
        " FROM run_log WHERE run_id = ? ORDER BY id",
        (run_id,),
    ).fetchall()
    return {**_summary(row, running, now or datetime.now(UTC)), "events": [dict(e) for e in events]}
