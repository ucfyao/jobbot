# tests/unit/test_progress.py
from __future__ import annotations

from datetime import UTC, datetime

from jobbot.pipeline import progress
from jobbot.pipeline.progress import Event


def test_events_go_to_the_reporters_in_force_and_nowhere_otherwise() -> None:
    seen: list[Event] = []
    progress.item("score_jobs", "ok", "nobody listens")  # no reporter: nothing happens
    with progress.reporting(seen.append):
        progress.stage_start("score_jobs")
        progress.expect("score_jobs", 2)
        progress.item("score_jobs", "ok", "72 → draft", application_id=3, label="AWS · Engineer")
        progress.stage_end("score_jobs", "1 scored", errors=["x"], stopped="quota")
    progress.item("score_jobs", "ok", "after: nobody listens")
    assert [(e.kind, e.total) for e in seen] == [("start", None), ("start", 2), ("item", None), ("end", None)]
    assert seen[2].application_id == 3 and seen[2].label == "AWS · Engineer"
    assert seen[3].result == "warn" and seen[3].errors == ("x",) and seen[3].stopped == "quota"


def test_a_failing_reporter_does_not_stop_the_others() -> None:
    seen: list[Event] = []

    def broken(event: Event) -> None:
        raise RuntimeError("disk full")

    with progress.reporting(broken, seen.append):
        progress.item("read_postings", "warn", "login wall")
    assert len(seen) == 1


def test_a_failed_stage_ends_with_an_error() -> None:
    seen: list[Event] = []
    with progress.reporting(seen.append):
        progress.stage_end("read_postings", "failed", errors=["boom"], failed=True)
    assert seen[0].result == "error"


def test_terminal_lines() -> None:
    at = datetime(2026, 12, 21, 3, 4, 5, tzinfo=UTC)
    clock = at.astimezone().strftime("%H:%M:%S")
    item = Event("score_jobs", "item", "ok", "72 → draft", label="AWS · Engineer", at=at)
    assert progress.line(item) == f"{clock} ✓ Score jobs          AWS · Engineer: 72 → draft"
    end = Event("score_jobs", "end", "ok", "1 scored", at=at)
    assert progress.line(end) == f"{clock} ✓ Score jobs          done: 1 scored"
    start = Event("score_jobs", "start", total=14, at=at)
    assert progress.line(start) == f"{clock}   Score jobs          14 to do"
    assert progress.line(Event("score_jobs", "start", at=at)) is None  # nothing worth a line


def test_terminal_lines_can_lead_with_the_application_id() -> None:
    at = datetime(2026, 12, 21, 3, 4, 5, tzinfo=UTC)
    clock = at.astimezone().strftime("%H:%M:%S")
    item = Event("apply_to_jobs", "item", "ok", "sent", application_id=7, label="AWS · Engineer", at=at)
    assert progress.line(item, ids=True) == f"{clock} ✓ Apply to jobs       #7 AWS · Engineer: sent"
    assert progress.line(item) == f"{clock} ✓ Apply to jobs       AWS · Engineer: sent"
