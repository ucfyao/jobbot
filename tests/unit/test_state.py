from __future__ import annotations

import re
from datetime import UTC, datetime
from pathlib import Path

import pytest

from jobbot.domain import state
from jobbot.domain.models import Actor, Application, Event, Status

S = Status
ROOT = Path(__file__).parents[2]


def app(status: Status, cv: Path | None = None, *, confirmed: bool = True) -> Application:
    stamp = datetime.now(UTC)
    return Application(
        id=1, job_id=1, status=status, cv_path=cv, confirmed=confirmed, created_at=stamp, updated_at=stamp
    )


def test_twelve_statuses_each_with_its_rules() -> None:
    assert len(Status) == 12
    assert set(state.TRANSITIONS) == set(Status)
    assert {S.REJECTED, S.OFFER} == state.TERMINAL


def test_every_status_reachable_from_discovered() -> None:
    seen, frontier = {S.DISCOVERED}, [S.DISCOVERED]
    while frontier:
        for nxt in state.TRANSITIONS[frontier.pop()]:
            if nxt not in seen:
                seen.add(nxt)
                frontier.append(nxt)
    assert seen == set(Status)


# Every move there is, by who makes it. Anything not here is refused: see the test below.
EXPECTED: dict[Actor, set[tuple[Status, Status]]] = {
    Actor.HUMAN: {
        (S.DISCOVERED, S.SKIPPED),
        (S.SCORED, S.SKIPPED),
        (S.GATED_OUT, S.SCORED),
        (S.DRAFTED, S.READY),
        (S.DRAFTED, S.SKIPPED),
        (S.READY, S.DRAFTED),
        (S.READY, S.SUBMITTED),
        (S.READY, S.SKIPPED),
        (S.SUBMITTED, S.READY),  # It was not sent: only while unconfirmed
        *{(S.SUBMITTED, s) for s in (S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER)},
        *{(S.REPLIED, s) for s in (S.INTERVIEW, S.REJECTED, S.OFFER)},
        *{(S.INTERVIEW, s) for s in (S.OFFER, S.REJECTED)},
        *{(S.GHOSTED, s) for s in (S.REPLIED, S.INTERVIEW, S.REJECTED)},
    },
    Actor.SYSTEM: {
        (S.DISCOVERED, S.SCORED),
        (S.SCORED, S.DRAFTED),
        (S.SCORED, S.GATED_OUT),
        (S.DRAFTED, S.READY),
        (S.READY, S.SUBMITTED),
        (S.READY, S.SKIPPED),
        (S.SUBMITTED, S.READY),  # the page showed nothing went: only while unconfirmed
        (S.SUBMITTED, S.GHOSTED),
        *{(S.SUBMITTED, s) for s in (S.REPLIED, S.INTERVIEW, S.REJECTED, S.OFFER)},
        *{(S.REPLIED, s) for s in (S.INTERVIEW, S.REJECTED, S.OFFER)},
        *{(S.INTERVIEW, s) for s in (S.OFFER, S.REJECTED)},
        *{(S.GHOSTED, s) for s in (S.REPLIED, S.INTERVIEW, S.REJECTED)},
    },
}


@pytest.mark.parametrize("actor", [Actor.HUMAN, Actor.SYSTEM])
@pytest.mark.parametrize("current", list(Status))
def test_every_allowed_move_works_and_every_other_is_refused(current: Status, actor: Actor) -> None:
    for target in Status:
        one = app(current, Path("cv.pdf"), confirmed=False)  # nothing else in the way
        if (current, target) in EXPECTED[actor]:
            state.check(one, target, actor)
        else:
            with pytest.raises(state.InvalidTransition):
                state.check(one, target, actor)


def test_ready_requires_a_cv() -> None:
    with pytest.raises(state.InvalidTransition, match="no tailored CV"):
        state.check(app(S.DRAFTED), S.READY, Actor.HUMAN)
    state.check(app(S.DRAFTED, Path("cv.pdf")), S.READY, Actor.HUMAN)


@pytest.mark.parametrize("actor", [Actor.HUMAN, Actor.SYSTEM])
def test_only_a_send_without_a_confirmation_goes_back_to_ready(actor: Actor) -> None:
    with pytest.raises(state.InvalidTransition, match="confirmed"):
        state.check(app(S.SUBMITTED, Path("cv.pdf")), S.READY, actor)
    state.check(app(S.SUBMITTED, Path("cv.pdf"), confirmed=False), S.READY, actor)


def test_the_person_cannot_move_one_whose_form_jobbot_has_open() -> None:
    one = app(S.READY, Path("cv.pdf"))
    for target in (S.SKIPPED, S.SUBMITTED, S.DRAFTED):
        with pytest.raises(state.InvalidTransition, match="form open"):
            state.check(one, target, Actor.HUMAN, filling=True)
    state.check(one, S.SUBMITTED, Actor.SYSTEM, filling=True)  # jobbot's own send
    assert state.moves(S.READY, has_cv=True, filling=True) == []


@pytest.mark.parametrize("filling", [True, False])
@pytest.mark.parametrize("confirmed", [True, False])
@pytest.mark.parametrize("has_cv", [True, False])
@pytest.mark.parametrize("current", list(Status))
def test_the_moves_offered_are_exactly_those_accepted(
    current: Status, has_cv: bool, confirmed: bool, filling: bool
) -> None:
    one = app(current, Path("cv.pdf") if has_cv else None, confirmed=confirmed)
    accepted = []
    for target in Status:
        try:
            state.check(one, target, Actor.HUMAN, filling=filling)
        except state.InvalidTransition:
            continue
        accepted.append(target)
    assert state.moves(current, has_cv=has_cv, confirmed=confirmed, filling=filling) == accepted


def test_every_decision_is_a_move_the_person_may_make() -> None:
    for name, (target, sources) in state.DECISIONS.items():
        assert sources, name
        for source in sources:
            assert state.allowed(source, target, Actor.HUMAN), (name, source)
    # Apply and It was not sent both lead to ready, from statuses that do not overlap.
    assert not state.DECISIONS["ready"][1] & state.DECISIONS["not_sent"][1]


@pytest.mark.parametrize("confirmed", [True, False])
@pytest.mark.parametrize("current", list(Status))
def test_the_decisions_offered_are_exactly_those_accepted(current: Status, confirmed: bool) -> None:
    offered = state.decisions(current, state.moves(current, has_cv=True, confirmed=confirmed))
    for name, (target, sources) in state.DECISIONS.items():
        one = app(current, Path("cv.pdf"), confirmed=confirmed)
        try:
            state.check(one, target, Actor.HUMAN)
            accepted = current in sources
        except state.InvalidTransition:
            accepted = False
        assert (name in offered) == accepted, name


def test_words_say_what_is_true_never_what_to_do() -> None:
    assert set(state.WORDS) == set(Status)
    for word in state.WORDS.values():
        assert not re.search(r"\b(you|your|turn|check|look)\b", word, re.IGNORECASE), word


def test_each_word_is_written_once() -> None:
    """The dashboard reads the words and lists from the server (/api/states): it keeps no copy."""
    words = set(state.WORDS.values())
    for path in (ROOT / "webapp/src").rglob("*.ts*"):
        if "settings" in path.parts:  # names of config files' groups ("Applying": the letter and answers)
            continue
        text = path.read_text(encoding="utf-8")
        for word in words:
            assert not re.search(rf"""['"`]{re.escape(word)}['"`]""", text), (path.name, word)


def event(before: Status | None, after: Status, actor: Actor, id_: int = 1) -> Event:
    return Event(
        id=id_,
        application_id=1,
        from_status=before,
        to_status=after,
        actor=actor,
        created_at=datetime.now(UTC),
    )


def test_the_persons_decisions_and_news_can_be_taken_back_once() -> None:
    taken_back = set()
    for before, targets in state.BY_YOU.items():
        for after in targets:
            back = state.undo_target(event(before, after, Actor.HUMAN))
            assert back == (before if after in state.REVERSIBLE else None), f"{before} -> {after}"
            if back is not None:
                taken_back.add((before, after))
                assert state.undo_target(event(after, back, Actor.HUMAN)) is None  # an undo is not undone
    assert (S.READY, S.DRAFTED) in taken_back  # back to Matched
    assert (S.READY, S.SUBMITTED) in taken_back  # I applied
    assert (S.SUBMITTED, S.READY) not in taken_back  # It was not sent


def test_what_jobbot_recorded_is_taken_back_only_when_it_came_from_an_email_or_is_a_skip() -> None:
    reply = event(S.SUBMITTED, S.REPLIED, Actor.SYSTEM)
    assert state.undo_target(reply) is None
    assert state.undo_target(reply, from_mail=True) == S.SUBMITTED
    assert state.undo_target(event(S.READY, S.SKIPPED, Actor.SYSTEM)) == S.READY
    assert state.undo_target(event(S.READY, S.SUBMITTED, Actor.SYSTEM)) is None  # its own send
    assert state.undo_target(event(S.SUBMITTED, S.GHOSTED, Actor.SYSTEM), from_mail=True) is None
    assert state.undo_target(event(None, S.DISCOVERED, Actor.SYSTEM)) is None
    assert state.undo_target(None) is None


def test_events_that_keep_the_status_do_not_stand_in_the_way_of_an_undo() -> None:
    history = [
        event(S.SUBMITTED, S.INTERVIEW, Actor.HUMAN, 1),
        event(S.INTERVIEW, S.INTERVIEW, Actor.HUMAN, 2),  # a new round
        event(S.INTERVIEW, S.INTERVIEW, Actor.HUMAN, 3),  # a note on the CV
    ]
    last = state.latest_change(history)
    assert last is not None and last.id == 1
    assert state.undo_target(last) == S.SUBMITTED


def test_a_status_is_written_in_one_place() -> None:
    writers = []
    for path in (ROOT / "src").rglob("*.py"):
        text = path.read_text(encoding="utf-8")
        writers += [path.name] * len(re.findall(r"UPDATE\s+applications\s+SET\s+[^;\"]*?\bstatus\s*=", text))
    assert writers == ["repo.py"]


def test_every_button_of_the_open_application_is_one_the_server_offers() -> None:
    """Each decision and each piece of news the next-step bar can send sits behind the server's own list for
    it (`decisions`, `moves`), within the few lines of its button."""
    lines = (ROOT / "webapp/src/components/next-step.tsx").read_text(encoding="utf-8").splitlines()
    outcomes = {"submitted": "submitted", "rejected": "rejected"}
    found = 0
    for i, text in enumerate(lines):
        for kind, name in re.findall(r"on(Review|Outcome)\('(\w+)'\)", text):
            near = "\n".join(lines[max(0, i - 4) : i + 1])
            if kind == "Review":
                assert name in state.DECISIONS, name
                guard = rf"(may|decisions\.includes)\('{name}'\)"
            else:
                guard = rf"(can|moves\.includes)\('{outcomes[name]}'\)"
            assert re.search(guard, near), f"line {i + 1}: on{kind}('{name}') without {guard}"
            found += 1
    assert found >= 8
