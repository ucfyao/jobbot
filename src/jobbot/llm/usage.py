"""What one real call of a model cost, and what the subscription said about its limits.

A provider reports every time it runs its CLI: a success, a failure and each retry alike. Anything the CLI
leaves out stays None: missing is not zero, and never a reason for a call to fail.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal


@dataclass(frozen=True)
class Usage:
    input_tokens: int | None = None  # without the ones read from the provider's cache
    cached_tokens: int | None = None
    output_tokens: int | None = None
    turns: int | None = None


@dataclass(frozen=True)
class LimitWindow:
    """How much of the subscription is used, over `minutes` (300 is 5 hours, 10080 a week)."""

    minutes: int
    used_percent: float
    resets_at: datetime | None = None


@dataclass(frozen=True)
class Attempt:
    """One run of the CLI."""

    outcome: Literal["ok", "error", "limit"] = "ok"
    seconds: float = 0
    error: str = ""  # a few words, never what was asked or answered
    usage: Usage = Usage()
    windows: Sequence[LimitWindow] = ()
    resets_at: datetime | None = None  # for a limit, when the CLI says


# Told of each attempt; False: a failed one is not to be tried again.
Report = Callable[[Attempt], bool]


def unreported(attempt: Attempt) -> bool:
    return True


_application: ContextVar[int | None] = ContextVar("jobbot_application", default=None)


@contextmanager
def calls_for(application_id: int) -> Iterator[None]:
    """The model calls made inside are recorded as this application's."""
    token = _application.set(application_id)
    try:
        yield
    finally:
        _application.reset(token)


def current_application() -> int | None:
    return _application.get()


# ── Reading what a CLI says, which may change with any version of it ─────────


def section(data: object, *path: str) -> dict[str, Any]:
    """The object at `path`, or an empty one."""
    for key in path:
        data = data.get(key) if isinstance(data, dict) else None
    return data if isinstance(data, dict) else {}


def number(value: object) -> float | None:
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else None


def count(value: object) -> int | None:
    found = number(value)
    return None if found is None or found < 0 else int(found)


def moment(value: object) -> datetime | None:
    """A time given in seconds since 1970."""
    seconds = number(value)
    try:
        return None if seconds is None else datetime.fromtimestamp(seconds, UTC)
    except (OverflowError, OSError, ValueError):
        return None
