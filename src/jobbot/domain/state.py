"""Application state machine: which status changes are allowed, and what each one requires.

Pure logic, no I/O. `db.repo.transition` applies a change and writes its event in one transaction.
"""

from __future__ import annotations

from jobbot.domain.models import Application, Status

S = Status

TRANSITIONS: dict[Status, frozenset[Status]] = {
    S.DISCOVERED: frozenset({S.SCORED, S.SKIPPED}),
    S.SCORED: frozenset({S.DRAFTED, S.GATED_OUT, S.SKIPPED}),
    S.GATED_OUT: frozenset({S.SCORED}),
    S.DRAFTED: frozenset({S.READY, S.SKIPPED, S.SCORED}),
    S.READY: frozenset({S.FILLING, S.NEEDS_MANUAL, S.SKIPPED, S.DRAFTED}),
    S.FILLING: frozenset({S.AWAITING_SUBMIT, S.BLOCKED, S.NEEDS_MANUAL, S.READY}),
    S.AWAITING_SUBMIT: frozenset({S.SUBMITTED, S.READY, S.SKIPPED, S.NEEDS_MANUAL}),
    S.BLOCKED: frozenset({S.READY, S.NEEDS_MANUAL, S.SKIPPED}),
    S.NEEDS_MANUAL: frozenset({S.READY, S.SUBMITTED, S.SKIPPED}),
    S.SKIPPED: frozenset({S.DISCOVERED}),
    S.SUBMITTED: frozenset({S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER, S.GHOSTED}),
    S.REPLIED: frozenset({S.INTERVIEW, S.REJECTED, S.OFFER, S.GHOSTED}),
    S.INTERVIEW: frozenset({S.OFFER, S.REJECTED, S.GHOSTED}),
    S.GHOSTED: frozenset({S.REPLIED, S.INTERVIEW, S.REJECTED}),
    S.REJECTED: frozenset(),
    S.OFFER: frozenset(),
}

TERMINAL: frozenset[Status] = frozenset(s for s, nxt in TRANSITIONS.items() if not nxt)

# Statuses that mean the application has left the pipeline and is in front of an employer.
SENT: frozenset[Status] = frozenset({S.SUBMITTED, S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER, S.GHOSTED})


class InvalidTransition(ValueError):
    def __init__(self, current: Status, target: Status, reasons: list[str] | None = None) -> None:
        self.current = current
        self.target = target
        self.reasons = reasons or []
        detail = f": {'; '.join(self.reasons)}" if self.reasons else ""
        super().__init__(f"cannot move {current} -> {target}{detail}")


def allowed(current: Status, target: Status) -> bool:
    return target in TRANSITIONS[current]


def guard_reasons(app: Application, target: Status) -> list[str]:
    """What the application still lacks before it may enter `target`. Empty means it may."""
    reasons: list[str] = []
    if target in (S.READY, S.FILLING, S.AWAITING_SUBMIT) and app.cv_path is None:
        reasons.append("no tailored CV")
    return reasons


def check(app: Application, target: Status) -> None:
    """Raise InvalidTransition unless `app` may move to `target`."""
    if not allowed(app.status, target):
        raise InvalidTransition(app.status, target)
    reasons = guard_reasons(app, target)
    if reasons:
        raise InvalidTransition(app.status, target, reasons)
