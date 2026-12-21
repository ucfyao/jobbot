"""Application state machine: who may change a status to what, what each change requires, and what can be
taken back. The only place these rules are written: the dashboard is told what `moves` allows.

Pure logic, no I/O. `db.repo` applies a change and writes its event in one transaction, and nothing else
writes a status.
"""

from __future__ import annotations

from collections.abc import Mapping

from jobbot.domain.models import Actor, Application, Event, Status

S = Status
Moves = Mapping[Status, frozenset[Status]]

# News about a sent application: the person's, or read from an email.
_NEWS: dict[Status, frozenset[Status]] = {
    S.SUBMITTED: frozenset({S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER}),
    S.REPLIED: frozenset({S.INTERVIEW, S.REJECTED, S.OFFER}),
    S.INTERVIEW: frozenset({S.OFFER, S.REJECTED}),
    S.GHOSTED: frozenset({S.REPLIED, S.INTERVIEW, S.REJECTED}),
}

BY_JOBBOT: Moves = {
    S.DISCOVERED: frozenset({S.SCORED}),
    S.SCORED: frozenset({S.DRAFTED, S.GATED_OUT}),
    S.DRAFTED: frozenset({S.READY}),
    S.READY: frozenset({S.FILLING, S.NEEDS_MANUAL, S.SKIPPED}),
    S.FILLING: frozenset({S.AWAITING_SUBMIT, S.BLOCKED, S.NEEDS_MANUAL, S.READY}),
    S.AWAITING_SUBMIT: frozenset({S.SUBMITTED, S.READY, S.NEEDS_MANUAL}),
    S.NEEDS_MANUAL: frozenset({S.SUBMITTED}),  # its receipt came by email
    **_NEWS,
    S.SUBMITTED: _NEWS[S.SUBMITTED] | {S.GHOSTED},
}

BY_YOU: Moves = {
    S.DISCOVERED: frozenset({S.SKIPPED}),
    S.SCORED: frozenset({S.SKIPPED}),
    S.GATED_OUT: frozenset({S.SCORED}),  # apply anyway
    S.DRAFTED: frozenset({S.READY, S.SKIPPED}),
    S.READY: frozenset({S.DRAFTED, S.SUBMITTED, S.SKIPPED}),
    # Only once nothing is at the form any more (`AT_FORM`): jobbot was stopped in the middle of it.
    S.FILLING: frozenset({S.READY, S.SUBMITTED}),
    S.AWAITING_SUBMIT: frozenset({S.READY, S.SUBMITTED}),
    S.BLOCKED: frozenset({S.READY, S.SUBMITTED, S.SKIPPED}),
    S.NEEDS_MANUAL: frozenset({S.READY, S.SUBMITTED, S.SKIPPED}),
    **_NEWS,
}

# Every change there is, whoever makes it.
TRANSITIONS: Moves = {
    s: BY_JOBBOT.get(s, frozenset[Status]()) | BY_YOU.get(s, frozenset[Status]()) for s in Status
}

# jobbot has the form open: a change by the person now would lose whether it was sent.
AT_FORM: frozenset[Status] = frozenset({S.FILLING, S.AWAITING_SUBMIT})
# The CV and the letter can be changed until a form is being filled, and the CV made anew before that.
EDITABLE: frozenset[Status] = frozenset({S.DRAFTED, S.READY, S.NEEDS_MANUAL, S.BLOCKED})
REDRAFTABLE: frozenset[Status] = frozenset({S.DRAFTED, S.READY})

# Statuses that mean the application has left the pipeline and is in front of an employer.
SENT: frozenset[Status] = frozenset({S.SUBMITTED, S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER, S.GHOSTED})

# They wrote back.
ANSWERED: frozenset[Status] = frozenset({S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER})

# What the person reads, on the dashboard (webapp/src/lib/format.ts has the same), in the brief and in the
# terminal. Several statuses share a word where the difference only matters to jobbot.
WORDS: dict[Status, str] = {
    S.DISCOVERED: "Getting ready",
    S.SCORED: "Getting ready",
    S.GATED_OUT: "Not a match",
    S.DRAFTED: "New",
    S.READY: "Applying",
    S.FILLING: "Applying",
    S.AWAITING_SUBMIT: "Applying",
    S.NEEDS_MANUAL: "Your turn",
    S.BLOCKED: "Your turn",
    S.SUBMITTED: "Applied",
    S.REPLIED: "Replied",
    S.INTERVIEW: "Interview",
    S.OFFER: "Offer",
    S.REJECTED: "Rejected",
    S.GHOSTED: "No reply",
    S.SKIPPED: "Skipped",
}

# What the person can take back: a skip, and news. What jobbot recorded itself is not theirs to take back,
# except a skip, or what it read in an email.
REVERSIBLE: frozenset[Status] = (SENT - {S.GHOSTED}) | {S.SKIPPED}
# Nothing leads on from these. A skip can still be taken back.
TERMINAL: frozenset[Status] = frozenset(s for s, nxt in TRANSITIONS.items() if not nxt) - {S.SKIPPED}


class InvalidTransition(ValueError):
    def __init__(self, current: Status, target: Status, reasons: list[str] | None = None) -> None:
        self.current = current
        self.target = target
        self.reasons = reasons or []
        detail = f": {'; '.join(self.reasons)}" if self.reasons else ""
        super().__init__(f"cannot move {current} -> {target}{detail}")


def allowed(current: Status, target: Status, actor: Actor) -> bool:
    by = BY_YOU if actor == Actor.HUMAN else BY_JOBBOT
    return target in by.get(current, frozenset())


def lacks(target: Status, *, has_cv: bool) -> list[str]:
    """What the application still lacks before it may enter `target`. Empty means it may."""
    return ["no tailored CV"] if target in (S.READY, *AT_FORM) and not has_cv else []


def moves(current: Status, *, has_cv: bool, held: bool) -> list[Status]:
    """Where the person may move an application now. `held`: a run is going, which may be at its form."""
    if held and current in AT_FORM:
        return []
    return [s for s in Status if allowed(current, s, Actor.HUMAN) and not lacks(s, has_cv=has_cv)]


def check(app: Application, target: Status, actor: Actor, *, held: bool = False) -> None:
    """Raise InvalidTransition unless `actor` may move `app` to `target`."""
    if not allowed(app.status, target, actor):
        raise InvalidTransition(app.status, target)
    reasons = lacks(target, has_cv=app.cv_path is not None)
    if held and actor == Actor.HUMAN and app.status in AT_FORM:
        reasons.append("jobbot is at its form: wait for it, or stop the run")
    if reasons:
        raise InvalidTransition(app.status, target, reasons)


def undo_target(last: Event, *, from_mail: bool = False) -> Status | None:
    """Where taking back `last`, an application's latest event, leads; None when it cannot be taken back.

    An undo goes against the arrows, so it is never one of the person's own moves: that tells it from
    them, and an undo is not undone."""
    if last.from_status is None or last.to_status not in REVERSIBLE:
        return None
    if last.actor == Actor.HUMAN:
        return last.from_status if allowed(last.from_status, last.to_status, Actor.HUMAN) else None
    theirs = from_mail or last.to_status == S.SKIPPED
    return last.from_status if theirs and last.from_status != last.to_status else None
