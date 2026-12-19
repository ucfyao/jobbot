from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest

from jobbot.domain import state
from jobbot.domain.models import Application, Status


def app(status: Status, cv: Path | None = None) -> Application:
    stamp = datetime.now(UTC)
    return Application(id=1, job_id=1, status=status, cv_path=cv, created_at=stamp, updated_at=stamp)


def test_every_status_has_an_entry() -> None:
    assert set(state.TRANSITIONS) == set(Status)


def test_targets_are_known_statuses() -> None:
    for targets in state.TRANSITIONS.values():
        assert targets <= set(Status)


def test_terminal_statuses() -> None:
    assert {Status.REJECTED, Status.OFFER} == state.TERMINAL


def test_every_status_reachable_from_discovered() -> None:
    seen, frontier = {Status.DISCOVERED}, [Status.DISCOVERED]
    while frontier:
        for nxt in state.TRANSITIONS[frontier.pop()]:
            if nxt not in seen:
                seen.add(nxt)
                frontier.append(nxt)
    assert seen == set(Status)


def test_happy_path_allowed() -> None:
    path = [
        Status.DISCOVERED,
        Status.SCORED,
        Status.DRAFTED,
        Status.READY,
        Status.FILLING,
        Status.AWAITING_SUBMIT,
        Status.SUBMITTED,
        Status.INTERVIEW,
        Status.OFFER,
    ]
    for current, target in zip(path, path[1:], strict=False):
        assert state.allowed(current, target), f"{current} -> {target}"


@pytest.mark.parametrize(
    ("current", "target"),
    [
        (Status.DISCOVERED, Status.SUBMITTED),
        (Status.DRAFTED, Status.SUBMITTED),
        (Status.SCORED, Status.READY),
        (Status.OFFER, Status.REJECTED),
        (Status.SUBMITTED, Status.READY),
    ],
)
def test_illegal_moves_raise(current: Status, target: Status) -> None:
    with pytest.raises(state.InvalidTransition):
        state.check(app(current, Path("cv.pdf")), target)


def test_ready_requires_a_cv() -> None:
    with pytest.raises(state.InvalidTransition, match="no tailored CV"):
        state.check(app(Status.DRAFTED), Status.READY)
    state.check(app(Status.DRAFTED, Path("cv.pdf")), Status.READY)
