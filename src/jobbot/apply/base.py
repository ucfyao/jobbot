"""The Applier protocol.

An applier fills one application form in a live browser session. When the form is ready it hands a
`Filled` to the `approve` callback; only if that returns True does the applier press the send control.
The model never sends: for agent appliers the send is done by code (apply/submit.py).
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from typing import Protocol, runtime_checkable

from pydantic import BaseModel, Field

from jobbot.domain.models import Application, BlockReason, Job


@dataclass(frozen=True)
class ApplyContext:
    application: Application
    job: Job
    cv_path: Path
    cover_path: Path | None
    dry_run: bool = True


def finished_cover(cover: Path | None) -> Path | None:
    """The cover letter, unless its text still has a [TODO]: one with a gap must not be sent."""
    if cover is None:
        return None
    text = cover.with_suffix(".txt")
    if text.is_file() and "[todo" in text.read_text(encoding="utf-8").lower():
        return None
    return cover


class Filled(BaseModel):
    """A form with every required field filled, not yet sent."""

    submit_selector: str
    summary: str = ""
    fields: dict[str, str] = Field(default_factory=dict)
    sources: dict[str, str] = Field(default_factory=dict)  # where each answer came from, by question
    screenshot: Path | None = None
    steps: int = 0


class Blocked(BaseModel):
    reason: BlockReason
    detail: str = ""
    screenshot: Path | None = None
    steps: int = 0


class OutcomeKind(StrEnum):
    SUBMITTED = "submitted"  # sent and the page confirmed it
    UNCONFIRMED = "unconfirmed"  # sent, no confirmation seen
    DRY_RUN = "dry_run"  # filled, not sent because dry_run
    DECLINED = "declined"  # filled, the person said no
    SKIPPED = "skipped"  # the person chose to drop this application
    BLOCKED = "blocked"
    FAILED = "failed"  # an error in our code or the browser


class ApplyOutcome(BaseModel):
    kind: OutcomeKind
    filled: Filled | None = None
    blocked: Blocked | None = None
    evidence: str = ""
    screenshot: Path | None = None
    trace_dir: Path | None = None


Approve = Callable[[Filled], Awaitable[bool]]


@runtime_checkable
class Applier(Protocol):
    name: str

    def can_handle(self, job: Job) -> bool: ...

    async def apply(self, ctx: ApplyContext, approve: Approve) -> ApplyOutcome:
        """Fill the form; call `approve` once it is ready (never in dry_run); send only on True."""
        ...
