"""Application state machine: who may change a status to what, what each change requires, and what can be
taken back. The only place these rules are written: the dashboard is told what `moves` allows, and the
words and lists it shows come from `WORDS` and `LISTS`. docs/states.md explains each status.

A status changes only when a step is done for good (scored, a CV written, sent, an answer came, no
answer for long) or the person decides (apply, skip, back to Matched, I applied, an undo). What happens on the
way is not a status: a try at a form that failed is in `apply_runs`, a form jobbot has open is
`applications.filling_since`, a send without a confirmation is `applications.confirmed`, and the
interview round is `applications.round`.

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
    S.DRAFTED: frozenset({S.READY}),  # draft.skip_review, or the approve_cvs stage
    # Sent (Send pressed, or a receipt email); skipped: the posting closed, or "Skip this job" at its form.
    S.READY: frozenset({S.SUBMITTED, S.SKIPPED}),
    **_NEWS,
    # Back to ready: Send was pressed and the page showed that nothing went (only while unconfirmed).
    S.SUBMITTED: _NEWS[S.SUBMITTED] | {S.GHOSTED, S.READY},
}

BY_YOU: Moves = {
    S.DISCOVERED: frozenset({S.SKIPPED}),
    S.SCORED: frozenset({S.SKIPPED}),
    S.GATED_OUT: frozenset({S.SCORED}),  # apply anyway
    S.DRAFTED: frozenset({S.READY, S.SKIPPED}),
    S.READY: frozenset({S.DRAFTED, S.SUBMITTED, S.SKIPPED}),  # back to Matched, I applied, skip
    **_NEWS,
    # Back to ready: "It was not sent", for a send jobbot saw no confirmation of.
    S.SUBMITTED: _NEWS[S.SUBMITTED] | {S.READY},
}

# Every change there is, whoever makes it.
TRANSITIONS: Moves = {
    s: BY_JOBBOT.get(s, frozenset[Status]()) | BY_YOU.get(s, frozenset[Status]()) for s in Status
}

# The CV and the letter can be changed, and the CV made anew, until the application is sent.
EDITABLE: frozenset[Status] = frozenset({S.DRAFTED, S.READY})
REDRAFTABLE: frozenset[Status] = EDITABLE

# Statuses that mean the application is in front of an employer.
SENT: frozenset[Status] = frozenset({S.SUBMITTED, S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER, S.GHOSTED})

# They wrote back.
ANSWERED: frozenset[Status] = frozenset({S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER})

# What the person reads, on the dashboard, in the brief and in the terminal: what is true of the
# application, never what to do (the buttons say that). The two statuses before a CV share a word: the
# difference only matters to jobbot.
WORDS: dict[Status, str] = {
    S.DISCOVERED: "Getting ready",
    S.SCORED: "Getting ready",
    S.GATED_OUT: "Not a match",
    S.DRAFTED: "Matched",
    S.READY: "Applying",
    S.SUBMITTED: "Applied",
    S.REPLIED: "Replied",
    S.INTERVIEW: "Interview",
    S.OFFER: "Offer",
    S.REJECTED: "Rejected",
    S.GHOSTED: "No reply",
    S.SKIPPED: "Skipped",
}

# The lists of the Applications page; "all" holds every application. Skipped ones fold under Matched.
LISTS: dict[str, frozenset[Status]] = {
    "new": frozenset({S.DRAFTED}),
    "applying": frozenset({S.READY}),
    "applied": SENT,
}

# The person's decisions by name (the dashboard's /api/review and `jobbot review`): the status each leads
# to, and the statuses it is made from. A move the state machine allows may still belong to another
# decision: "It was not sent" and Apply both lead to ready, and only the first is for a sent application.
DECISIONS: dict[str, tuple[Status, frozenset[Status]]] = {
    "ready": (S.READY, frozenset({S.DRAFTED})),  # Apply
    "skip": (S.SKIPPED, frozenset(s for s, nxt in BY_YOU.items() if S.SKIPPED in nxt)),
    "draft": (S.DRAFTED, frozenset({S.READY})),  # Back to Matched
    "rescue": (S.SCORED, frozenset({S.GATED_OUT})),  # Apply anyway
    "not_sent": (S.READY, frozenset({S.SUBMITTED})),  # It was not sent
}

# What the person can take back: their own decisions (back to Matched, a skip, news), a skip jobbot made, and
# what it read in an email. jobbot's own send cannot be undone: "It was not sent" says so instead.
REVERSIBLE: frozenset[Status] = (SENT - {S.GHOSTED}) | {S.SKIPPED, S.DRAFTED}
# Nothing leads on from these. A skip can still be taken back.
TERMINAL: frozenset[Status] = frozenset(s for s, nxt in TRANSITIONS.items() if not nxt) - {S.SKIPPED}

FILLING = "jobbot has its form open: wait for it, or stop the run"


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


def lacks(current: Status, target: Status, *, has_cv: bool, confirmed: bool = True) -> list[str]:
    """What stands between the application and `target`, whoever moves it. Empty means nothing does."""
    reasons = []
    if target == S.READY and not has_cv:
        reasons.append("no tailored CV")
    if current == S.SUBMITTED and target == S.READY and confirmed:
        reasons.append("it was sent and that was confirmed")
    return reasons


def moves(current: Status, *, has_cv: bool, confirmed: bool = True, filling: bool = False) -> list[Status]:
    """Where the person may move an application now. `filling`: jobbot has its form open."""
    if filling:
        return []
    return [
        s
        for s in Status
        if allowed(current, s, Actor.HUMAN) and not lacks(current, s, has_cv=has_cv, confirmed=confirmed)
    ]


def decisions(current: Status, offered: list[Status]) -> list[str]:
    """The person's decisions that can be made now, out of the moves `offered` (`moves`)."""
    return [name for name, (target, sources) in DECISIONS.items() if current in sources and target in offered]


def check(app: Application, target: Status, actor: Actor, *, filling: bool = False) -> None:
    """Raise InvalidTransition unless `actor` may move `app` to `target`. `filling`: jobbot has its form
    open, which only jobbot's own moves may change."""
    if not allowed(app.status, target, actor):
        raise InvalidTransition(app.status, target)
    reasons = lacks(app.status, target, has_cv=app.cv_path is not None, confirmed=app.confirmed)
    if filling and actor == Actor.HUMAN:
        reasons.append(FILLING)
    if reasons:
        raise InvalidTransition(app.status, target, reasons)


def latest_change(events: list[Event]) -> Event | None:
    """The latest event that changed the status. Events that keep it (a CV edited, a new round, a send
    confirmed) are history only, and do not stand in the way of an undo."""
    return next((e for e in reversed(events) if e.from_status != e.to_status), None)


def undo_target(last: Event | None, *, from_mail: bool = False) -> Status | None:
    """Where taking back `last`, an application's latest change, leads; None when it cannot be taken back.

    An undo goes against the arrows, so it is never one of the person's own moves: that tells it from
    them, and an undo is not undone."""
    if last is None or last.from_status is None or last.to_status not in REVERSIBLE:
        return None
    if last.actor == Actor.HUMAN:
        return last.from_status if allowed(last.from_status, last.to_status, Actor.HUMAN) else None
    theirs = from_mail or last.to_status == S.SKIPPED
    return last.from_status if theirs else None
