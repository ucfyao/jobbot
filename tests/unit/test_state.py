from __future__ import annotations

import re
from datetime import UTC, datetime
from pathlib import Path

import pytest

from jobbot.domain import state
from jobbot.domain.models import Actor, Application, Event, Status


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
        actors = [a for a in (Actor.SYSTEM, Actor.HUMAN) if state.allowed(current, target, a)]
        assert actors, f"{current} -> {target}"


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
    for actor in Actor:
        with pytest.raises(state.InvalidTransition):
            state.check(app(current, Path("cv.pdf")), target, actor)


def test_ready_requires_a_cv() -> None:
    with pytest.raises(state.InvalidTransition, match="no tailored CV"):
        state.check(app(Status.DRAFTED), Status.READY, Actor.HUMAN)
    state.check(app(Status.DRAFTED, Path("cv.pdf")), Status.READY, Actor.HUMAN)


def test_every_status_has_the_same_words_in_the_terminal_and_on_the_dashboard() -> None:
    assert set(state.WORDS) == set(Status)
    source = (Path(__file__).parents[2] / "webapp/src/lib/format.ts").read_text(encoding="utf-8")
    table = source.split("const STATUS_TEXT", 1)[1].split("\n}", 1)[0]
    words = dict(re.findall(r"^  (\w+): '(.+)',$", table, re.MULTILINE))
    assert words == {str(status): word for status, word in state.WORDS.items()}


@pytest.mark.parametrize(
    ("current", "target", "actor"),
    [
        (Status.READY, Status.FILLING, Actor.HUMAN),  # only jobbot fills a form
        (Status.FILLING, Status.SKIPPED, Actor.HUMAN),
        (Status.READY, Status.SUBMITTED, Actor.SYSTEM),  # jobbot sends through the form only
        (Status.GATED_OUT, Status.SCORED, Actor.SYSTEM),  # only the person overrules the score
        (Status.SUBMITTED, Status.GHOSTED, Actor.HUMAN),
        (Status.READY, Status.DRAFTED, Actor.AGENT),
    ],
)
def test_each_side_makes_only_its_own_moves(current: Status, target: Status, actor: Actor) -> None:
    with pytest.raises(state.InvalidTransition):
        state.check(app(current, Path("cv.pdf")), target, actor)


@pytest.mark.parametrize("current", sorted(state.AT_FORM))
def test_the_person_cannot_change_one_whose_form_jobbot_has_open(current: Status) -> None:
    one = app(current, Path("cv.pdf"))
    for target in (Status.READY, Status.SUBMITTED):
        with pytest.raises(state.InvalidTransition, match="at its form"):
            state.check(one, target, Actor.HUMAN, held=True)
        state.check(one, target, Actor.HUMAN, held=False)  # jobbot was stopped in the middle of it
    state.check(one, Status.READY, Actor.SYSTEM, held=True)
    assert state.moves(current, has_cv=True, held=True) == []


@pytest.mark.parametrize("held", [True, False])
@pytest.mark.parametrize("has_cv", [True, False])
@pytest.mark.parametrize("current", list(Status))
def test_the_moves_offered_are_exactly_those_accepted(current: Status, has_cv: bool, held: bool) -> None:
    accepted = []
    for target in Status:
        try:
            state.check(app(current, Path("cv.pdf") if has_cv else None), target, Actor.HUMAN, held=held)
        except state.InvalidTransition:
            continue
        accepted.append(target)
    assert state.moves(current, has_cv=has_cv, held=held) == accepted


def event(before: Status | None, after: Status, actor: Actor) -> Event:
    return Event(
        id=1, application_id=1, from_status=before, to_status=after, actor=actor, created_at=datetime.now(UTC)
    )


def test_a_skip_and_the_persons_news_can_be_taken_back_once() -> None:
    taken_back = 0
    for before, targets in state.BY_YOU.items():
        for after in targets:
            back = state.undo_target(event(before, after, Actor.HUMAN))
            assert back == (before if after in state.REVERSIBLE else None), f"{before} -> {after}"
            if back is not None:
                taken_back += 1
                assert state.undo_target(event(after, back, Actor.HUMAN)) is None  # an undo is not undone
    assert taken_back > 10


def test_what_jobbot_recorded_is_taken_back_only_when_it_came_from_an_email_or_is_a_skip() -> None:
    reply = event(Status.SUBMITTED, Status.REPLIED, Actor.SYSTEM)
    assert state.undo_target(reply) is None
    assert state.undo_target(reply, from_mail=True) == Status.SUBMITTED
    assert state.undo_target(event(Status.READY, Status.SKIPPED, Actor.SYSTEM)) == Status.READY
    assert state.undo_target(event(Status.SUBMITTED, Status.GHOSTED, Actor.SYSTEM), from_mail=True) is None
    assert state.undo_target(event(None, Status.DISCOVERED, Actor.SYSTEM)) is None
    assert state.undo_target(event(Status.INTERVIEW, Status.INTERVIEW, Actor.HUMAN)) is None  # a round


def test_a_status_is_written_in_one_place() -> None:
    writers = []
    for path in (Path(__file__).parents[2] / "src").rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        writers += [path.name] * len(re.findall(r"UPDATE\s+applications\s+SET\s+[^;\"]*?\bstatus\s*=", text))
    assert writers == ["repo.py"]
