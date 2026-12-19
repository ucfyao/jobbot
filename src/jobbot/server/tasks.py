"""The one background task the dashboard runs at a time: a pipeline run, or an apply.

Like ApplyPilot's search_state, a single-process guard: it stops two runs started from the browser
from overlapping, not a `jobbot run` from the terminal (SQLite's WAL and busy timeout keep that safe,
just slower). Each task runs on its own thread with its own event loop and database connection.

An apply started here asks the person before every send (and for any question only they can
answer) through `ask`: the question waits in `decisions` until the dashboard answers it.
"""

from __future__ import annotations

import asyncio
import itertools
import logging
import threading
from collections.abc import Callable, Coroutine
from concurrent.futures import Future
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from jobbot.server.contracts import Decision, TaskState

log = logging.getLogger(__name__)

Work = Callable[["Task"], Coroutine[Any, Any, None]]


class Busy(Exception):
    """Another task is still running."""


class Task:
    def __init__(self, kind: str, label: str) -> None:
        self.state = TaskState(kind=kind, label=label, running=True, started_at=datetime.now(UTC))  # type: ignore[arg-type]
        self._lock = threading.Lock()
        self._ids = itertools.count(1)
        self._waiting: dict[int, tuple[Decision, Future[str], Path | None]] = {}

    def say(self, line: str) -> None:
        with self._lock:
            self.state.lines.append(line)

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

    def screenshot(self, decision_id: int) -> Path | None:
        with self._lock:
            waiting = self._waiting.get(decision_id)
        return waiting[2] if waiting else None

    def snapshot(self) -> TaskState:
        with self._lock:
            state = self.state.model_copy(deep=True)
            state.decisions = [decision.model_copy() for decision, _, _ in self._waiting.values()]
        return state

    def finish(self, error: str | None = None) -> None:
        with self._lock:
            self.state.running = False
            self.state.error = error
            self.state.finished_at = datetime.now(UTC)


class Tasks:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.current: Task | None = None

    def start(self, kind: str, label: str, work: Work) -> Task:
        with self._lock:
            if self.current is not None and self.current.state.running:
                raise Busy(f"{self.current.state.label} is still running")
            task = self.current = Task(kind, label)
        threading.Thread(target=self._run, args=(task, work), daemon=True, name=f"jobbot-{kind}").start()
        return task

    @staticmethod
    def _run(task: Task, work: Work) -> None:
        try:
            asyncio.run(work(task))
        except Exception as error:  # noqa: BLE001 - shown on the dashboard, the server keeps going
            log.exception("%s failed", task.state.label)
            task.finish(f"{type(error).__name__}: {error}")
        else:
            task.finish()
