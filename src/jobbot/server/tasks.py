"""The one background task the dashboard runs at a time: a pipeline run, or an apply.

A single-process guard: it stops two runs started from the browser
from overlapping, not a `jobbot run` from the terminal (SQLite's WAL and busy timeout keep that safe,
just slower). Each task runs on its own thread with its own event loop and database connection.

An apply started here asks the person before every send (and for any question only they can
answer) through `ask`: the question waits in `decisions` until the dashboard answers it.

Each task is recorded as a run (db/run_log.py): its log is what `/api/task` shows while it goes.
"""

from __future__ import annotations

import asyncio
import contextlib
import itertools
import logging
import sqlite3
import threading
from collections.abc import Callable, Coroutine
from concurrent.futures import Future
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from jobbot.db.connect import connect
from jobbot.db.run_log import RunLog
from jobbot.pipeline import progress
from jobbot.pipeline.progress import Event
from jobbot.server.contracts import Decision, RunEvent, StageProgress, TaskState

log = logging.getLogger(__name__)

Work = Callable[["Task"], Coroutine[Any, Any, None]]


class Busy(Exception):
    """Another task is still running."""


def _event(event: Event) -> RunEvent:
    return RunEvent(
        at=event.at,
        stage=event.stage,
        kind=event.kind,
        result=event.result,
        text=event.text,
        application_id=event.application_id,
        label=event.label,
    )


class Task:
    def __init__(self, kind: str, label: str, log: RunLog | None = None) -> None:
        self.state = TaskState(kind=kind, label=label, running=True, started_at=datetime.now(UTC))  # type: ignore[arg-type]
        self.log = log
        self._lock = threading.Lock()
        self._ids = itertools.count(1)
        self._waiting: dict[int, tuple[Decision, Future[str], Path | None]] = {}
        self._main: asyncio.Task[None] | None = None  # the work, once its loop runs
        self._loop: asyncio.AbstractEventLoop | None = None
        self._held = False  # an application is being sent: a stop waits

    def say(self, line: str, result: progress.Result = "info") -> None:
        """A line for the person, kept in the run's log."""
        progress.item(self.state.kind, result, line)

    async def ask(self, decision: Decision, screenshot: Path | None = None) -> str:
        """Wait for the person's answer to `decision` (its id is assigned here)."""
        answer: Future[str] = Future()
        with self._lock:
            decision.id = next(self._ids)
            decision.has_screenshot = bool(screenshot and screenshot.is_file())
            self._waiting[decision.id] = (decision, answer, screenshot)
        try:
            return await asyncio.wrap_future(answer)
        finally:
            with self._lock:
                self._waiting.pop(decision.id, None)

    def answer(self, decision_id: int, value: str) -> bool:
        with self._lock:
            waiting = self._waiting.get(decision_id)
        if waiting is None or waiting[1].done():
            return False
        waiting[1].set_result(value)
        return True

    async def main(self, work: Work) -> None:
        """The work, as something `stop` can cancel."""
        with self._lock:
            self._main, self._loop = asyncio.current_task(), asyncio.get_running_loop()
            stopped = self.state.stopping
        if stopped:  # before it began
            raise asyncio.CancelledError
        await work(self)

    def stop(self) -> bool:
        """End the work where it is; False when it has ended already. Asking twice changes nothing."""
        with self._lock:
            if not self.state.running:
                return False
            loop = None if self.state.stopping else self._loop
            self.state.stopping = True
        if loop is not None:
            with contextlib.suppress(RuntimeError):  # the loop closed: the work has just ended
                loop.call_soon_threadsafe(self._cancel)
        return True

    def _cancel(self) -> None:
        with self._lock:
            held, main = self._held, self._main
        if not held and main is not None:
            main.cancel()

    def hold(self, on: bool) -> bool:
        """Keep a stop waiting while an application is sent; returns whether one is wanted."""
        with self._lock:
            if on and self.state.stopping:
                return True
            self._held = on
            return self.state.stopping

    def screenshot(self, decision_id: int) -> Path | None:
        with self._lock:
            waiting = self._waiting.get(decision_id)
        return waiting[2] if waiting else None

    def snapshot(self) -> TaskState:
        with self._lock:
            state = self.state.model_copy(deep=True)
            state.decisions = [decision.model_copy() for decision, _, _ in self._waiting.values()]
        if self.log is not None:
            stages, events, current = self.log.view()
            state.run_id = self.log.run_id
            state.summary = self.log.summary
            state.stages = [StageProgress(**asdict(stage)) for stage in stages]
            state.events = [_event(event) for event in events]
            state.current = _event(current) if current else None
        return state

    def finish(self, error: str | None = None, *, stopped: bool = False) -> None:
        if self.log is not None:
            self.log.finish(
                error=error, stopped=stopped
            )  # stored first: /api/runs must not see a finished task as running
        with self._lock:
            self.state.running = False
            self.state.error = error
            self.state.finished_at = datetime.now(UTC)


@dataclass(frozen=True)
class _Follow:
    label: str
    make: Callable[[], Work]
    needed: Callable[[], bool]


class Tasks:
    """One task at a time; each is recorded in the run history of the database `db()` names."""

    def __init__(self, db: Callable[[], Path] | None = None) -> None:
        self._lock = threading.Lock()
        self._db = db
        self.current: Task | None = None
        self._after: list[_Follow] = []

    def follow(self, label: str, make: Callable[[], Work], needed: Callable[[], bool]) -> None:
        """Do the work of `make` now, or as soon as the current task has ended, if it is still `needed` then.
        A task stopped by the person takes what waits for it with it."""
        with self._lock:
            self._after.append(_Follow(label, make, needed))
        self._next()

    def _next(self) -> None:
        while True:
            with self._lock:
                if not self._after or (self.current is not None and self.current.state.running):
                    return
                follow = self._after.pop(0)
            if not follow.needed():
                continue
            try:
                self.start("run", follow.label, follow.make())
            except Busy:  # another was started this very moment
                with self._lock:
                    self._after.insert(0, follow)
            return

    def start(self, kind: str, label: str, work: Work) -> Task:
        with self._lock:
            if self.current is not None and self.current.state.running:
                raise Busy(f"{self.current.state.label} is still running")
            conn = connect(self._db(), migrate=False) if self._db else None
            try:
                log = RunLog.start(conn, kind, label, "dashboard") if conn else None
            except BaseException:
                if conn is not None:
                    conn.close()
                raise
            task = self.current = Task(kind, label, log)
        threading.Thread(
            target=self._run, args=(task, work, conn), daemon=True, name=f"jobbot-{kind}"
        ).start()
        return task

    def _run(self, task: Task, work: Work, conn: sqlite3.Connection | None) -> None:
        try:
            with progress.reporting(*([task.log] if task.log else [])):
                asyncio.run(task.main(work))
        except asyncio.CancelledError:
            with self._lock:
                self._after.clear()
            task.finish(stopped=True)
        except Exception as error:  # noqa: BLE001 - shown on the dashboard, the server keeps going
            log.exception("%s failed", task.state.label)
            task.finish(f"{type(error).__name__}: {error}")
        else:
            task.finish()
        finally:
            if conn is not None:
                conn.close()
            self._next()
