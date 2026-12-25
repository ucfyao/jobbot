# src/jobbot/pipeline/progress.py
"""What a run is doing as it does it: each stage reports the items it handles (design 2026-12-21 §3).

Stages call `expect`, `item` and `stage_end`; the runner calls `stage_start` and `stage_end` around each
stage. Whoever starts the run decides where the events go with `reporting(...)`: the run log in the
database, the terminal, a test's list. With no reporter in force the calls do nothing, so a stage
called on its own (a test, a redraft) is unaffected.
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal

from jobbot.domain.stages import title

log = logging.getLogger(__name__)

Kind = Literal["start", "item", "end"]
Result = Literal["ok", "skip", "warn", "error", "busy", "info"]


@dataclass(frozen=True)
class Event:
    stage: str
    kind: Kind
    result: Result = "info"
    text: str = ""
    application_id: int | None = None
    label: str = ""  # "Company · Title", or a source name in discover
    total: int | None = None  # start: how many items the stage expects, when known
    errors: tuple[str, ...] = ()  # end
    stopped: str = ""  # end: why the stage stopped early (quota, subscription limit)
    at: datetime = field(default_factory=lambda: datetime.now(UTC))


# The person changed an application while a stage worked on it: theirs counts.
MOVED_ON = "you moved it on meanwhile"

Reporter = Callable[[Event], None]
_reporters: ContextVar[tuple[Reporter, ...]] = ContextVar("jobbot_progress", default=())


@contextmanager
def reporting(*reporters: Reporter) -> Iterator[None]:
    """Send the events of the code run inside to `reporters` (asyncio tasks started inside inherit them)."""
    token = _reporters.set(reporters)
    try:
        yield
    finally:
        _reporters.reset(token)


def emit(event: Event) -> None:
    for reporter in _reporters.get():
        try:
            reporter(event)
        except Exception:  # noqa: BLE001 - a reporter failing must never fail the run
            log.exception("progress reporter failed on %s", event)


def stage_start(stage: str) -> None:
    emit(Event(stage, "start"))


def expect(stage: str, total: int) -> None:
    """How many items the stage is about to handle."""
    emit(Event(stage, "start", total=total))


def item(
    stage: str, result: Result, text: str, *, application_id: int | None = None, label: str = ""
) -> None:
    emit(Event(stage, "item", result, text, application_id, label))


def stage_end(
    stage: str, summary: str, *, errors: Sequence[str] = (), stopped: str = "", failed: bool = False
) -> None:
    result: Result = "error" if failed else "warn" if stopped else "ok"
    emit(Event(stage, "end", result, summary, errors=tuple(errors), stopped=stopped))


def job_label(company: str, title: str) -> str:
    return f"{company} · {title}"


MARKS: dict[Result, str] = {"ok": "✓", "skip": "–", "warn": "!", "error": "✗", "busy": "…", "info": " "}


def line(event: Event, *, ids: bool = False) -> str | None:
    """The event as `jobbot run` prints it; None for events not worth a line. With `ids`, an
    application's id leads its label (for `jobbot track --submitted <id>`)."""
    clock = event.at.astimezone().strftime("%H:%M:%S")
    if event.kind == "start":
        return None if event.total is None else f"{clock}   {title(event.stage):<19} {event.total} to do"
    if event.kind == "end":
        return f"{clock} {MARKS[event.result]} {title(event.stage):<19} done: {event.text}"
    tag = f"#{event.application_id} " if ids and event.application_id is not None else ""
    who = f"{tag}{event.label}: " if event.label else ""
    return f"{clock} {MARKS[event.result]} {title(event.stage):<19} {who}{event.text}"
