from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

from jobbot.db import repo
from jobbot.db.connect import create_schema
from jobbot.domain.ats import initial_ats
from jobbot.domain.models import Actor, ApplyRun, Evaluation, GhostRisk, Platform, RawJob, Status
from jobbot.pipeline.stats import stats
from jobbot.pipeline.track import record

NOW = datetime(2026, 12, 19, 8, tzinfo=UTC)  # a Saturday; its ISO week starts Monday 14 December


def job(
    conn: sqlite3.Connection,
    n: int,
    *,
    found_days_ago: int = 1,
    platform: Platform = Platform.LINKEDIN,
    location: str = "Sydney, NSW",
    work_mode: str | None = None,
    query: str | None = "backend",
) -> int:
    raw = RawJob.model_validate(
        {
            "source": platform.value,
            "source_id": str(n),
            "platform": platform,
            "url": f"https://example.com/{n}",
            "title": f"Engineer {n}",
            "company": f"Company {n}",
            "location": location,
            "work_mode": work_mode,
            "description": "Python.",
        }
    )
    created, _ = repo.add_discovered(conn, raw, ats=initial_ats(raw), query=query)
    stamp = (NOW - timedelta(days=found_days_ago)).isoformat(timespec="seconds")
    conn.execute("UPDATE jobs SET discovered_at = ? WHERE id = ?", (stamp, created.id))
    app = repo.application_for_job(conn, created.id)
    assert app is not None
    return app.id


def scored(conn: sqlite3.Connection, app_id: int, score: int = 80, risk: GhostRisk = GhostRisk.LOW) -> None:
    app = repo.get_application(conn, app_id)
    assert app is not None
    repo.add_evaluation(
        conn,
        Evaluation(
            job_id=app.job_id,
            score=score,
            ghost_risk=risk,
            master="backend",
            provider="fake",
            prompt_version="1",
        ),
    )
    repo.transition(conn, app_id, Status.SCORED, actor=Actor.SYSTEM)


def move(conn: sqlite3.Connection, app_id: int, *statuses: Status) -> None:
    for status in statuses:
        if status == Status.READY:
            repo.update_application(conn, app_id, cv_path=Path("/tmp/cv.pdf"))  # ready needs a tailored CV
        repo.transition(conn, app_id, status, actor=Actor.SYSTEM)


def sent(conn: sqlite3.Connection, app_id: int, days_ago: int = 1) -> None:
    scored(conn, app_id)
    move(conn, app_id, Status.DRAFTED, Status.READY, Status.NEEDS_MANUAL, Status.SUBMITTED)
    stamp = (NOW - timedelta(days=days_ago)).isoformat(timespec="seconds")
    conn.execute("UPDATE applications SET submitted_at = ? WHERE id = ?", (stamp, app_id))


def blocked(conn: sqlite3.Connection, app_id: int, reason: str) -> None:
    repo.record_apply_run(
        conn, ApplyRun(application_id=app_id, applier="agent", result="blocked", reason=reason)
    )


def step(result: object, key: str):  # noqa: ANN201 - test helper
    return next(s for s in result.funnel if s.key == key)  # type: ignore[attr-defined]


def test_the_funnel_follows_every_job_found_and_nests(conn: sqlite3.Connection) -> None:
    job(conn, 1)  # not scored yet
    gated = job(conn, 2)
    scored(conn, gated, score=40)
    move(conn, gated, Status.GATED_OUT)
    drafted = job(conn, 3)
    scored(conn, drafted)
    move(conn, drafted, Status.DRAFTED)
    interviewed = job(conn, 4)
    sent(conn, interviewed)
    record(conn, interviewed, "interview")

    result = stats(conn, now=NOW)
    counts = {s.key: s.count for s in result.funnel}
    assert counts == {
        "found": 4,
        "passed": 2,
        "drafted": 2,
        "approved": 1,
        "sent": 1,
        "answered": 1,
        "interview": 1,
        "offer": 0,
    }
    assert [s.label for s in result.funnel][:2] == ["Found", "A match"]


def test_each_step_says_why_applications_stopped_there(conn: sqlite3.Connection) -> None:
    job(conn, 1)
    low = job(conn, 2)
    scored(conn, low, score=40)
    move(conn, low, Status.GATED_OUT)
    ghost = job(conn, 3)
    scored(conn, ghost, score=90, risk=GhostRisk.HIGH)
    move(conn, ghost, Status.GATED_OUT)
    waiting = job(conn, 4)
    scored(conn, waiting)
    move(conn, waiting, Status.DRAFTED)
    skipped = job(conn, 5)
    scored(conn, skipped)
    move(conn, skipped, Status.DRAFTED)
    repo.transition(conn, skipped, Status.SKIPPED, actor=Actor.HUMAN)
    stuck = job(conn, 6)
    scored(conn, stuck)
    move(conn, stuck, Status.DRAFTED, Status.READY, Status.NEEDS_MANUAL)
    repo.record_apply_run(
        conn, ApplyRun(application_id=stuck, applier="agent", result="blocked", reason="captcha")
    )
    ghosted = job(conn, 7)
    sent(conn, ghosted)
    move(conn, ghosted, Status.GHOSTED)
    silent = job(conn, 8)
    sent(conn, silent)

    result = stats(conn, now=NOW)
    reasons = lambda key: {(r.text, r.count, r.waiting) for r in step(result, key).reasons}  # noqa: E731
    assert reasons("passed") == {
        ("score too low", 1, False),
        ("high ghost risk", 1, False),
        ("not scored yet", 1, True),
    }
    assert reasons("approved") == {("new, waiting for you", 1, True), ("skipped", 1, False)}
    assert reasons("sent") == {("your turn: captcha", 1, True)}
    assert reasons("answered") == {("no reply", 1, False), ("no reply yet", 1, True)}
    assert step(result, "found").reasons == []


def test_a_long_apply_reason_is_cut_to_its_first_sentence(conn: sqlite3.Connection) -> None:
    app_id = job(conn, 1)
    scored(conn, app_id)
    move(conn, app_id, Status.DRAFTED, Status.READY, Status.NEEDS_MANUAL)
    blocked(conn, app_id, "The site asks for an account. No password was given, so it stopped.")
    long = job(conn, 2)
    scored(conn, long)
    move(conn, long, Status.DRAFTED, Status.READY, Status.NEEDS_MANUAL)
    blocked(conn, long, "x" * 80)
    texts = {r.text for r in step(stats(conn, now=NOW), "sent").reasons}
    assert "your turn: The site asks for an account" in texts
    assert f"your turn: {'x' * 59}…" in texts


def test_reasons_beyond_the_top_three_are_summed_as_other(conn: sqlite3.Connection) -> None:
    for n, reason in enumerate(["captcha", "login wall", "file upload", "unknown field", "unknown field"]):
        app_id = job(conn, n)
        scored(conn, app_id)
        move(conn, app_id, Status.DRAFTED, Status.READY, Status.NEEDS_MANUAL)
        repo.record_apply_run(
            conn, ApplyRun(application_id=app_id, applier="agent", result="blocked", reason=reason)
        )
    reasons = step(stats(conn, now=NOW), "sent").reasons
    assert [(r.text, r.count) for r in reasons][0] == ("your turn: unknown field", 2)
    assert len(reasons) == 4 and reasons[-1].text == "other" and reasons[-1].count == 1


def test_the_range_picks_jobs_by_the_day_they_were_found(conn: sqlite3.Connection) -> None:
    old = job(conn, 1, found_days_ago=40)
    sent(conn, old, days_ago=2)  # sent recently, but found before the range
    job(conn, 2, found_days_ago=3)
    result = stats(conn, days=30, now=NOW)
    assert step(result, "found").count == 1 and step(result, "sent").count == 0
    assert result.days == 30
    assert step(stats(conn, now=NOW), "found").count == 2


def test_weekly_counts_each_event_in_the_week_it_happened(conn: sqlite3.Connection) -> None:
    early = job(conn, 1, found_days_ago=20)  # week of 23 November
    sent(conn, early, days_ago=2)  # sent this week
    job(conn, 2, found_days_ago=200)  # older than twelve weeks: not shown
    weekly = stats(conn, days=7, now=NOW).weekly  # the range does not apply here
    assert len(weekly) == 12 and weekly[-1].week == "2026-12-14" and weekly[0].week == "2026-09-28"
    by_week = {w.week: w for w in weekly}
    assert by_week["2026-11-23"].found == 1
    assert by_week["2026-12-14"].sent == 1
    assert sum(w.found for w in weekly) == 1


def test_the_breakdown_splits_the_funnel_by_dimension(conn: sqlite3.Connection) -> None:
    a = job(conn, 1, location="Sydney, NSW", work_mode="hybrid", query="backend")
    sent(conn, a)
    record(conn, a, "rejected")
    job(conn, 2, platform=Platform.INDEED, location="", query=None)
    result = stats(conn, now=NOW)
    source = {row.key: row for row in result.by["source"]}
    assert (source["linkedin"].found, source["linkedin"].passed, source["linkedin"].sent) == (1, 1, 1)
    assert (source["linkedin"].answered, source["linkedin"].interviews) == (1, 0)
    assert source["indeed"].passed == 0
    assert {row.key for row in result.by["location"]} == {"Sydney", "(none)"}
    assert {row.key for row in result.by["work_mode"]} == {"hybrid", "(unknown)"}
    assert {row.key for row in result.by["query"]} == {"backend", "(not recorded)"}
    assert {row.key for row in result.by["score"]} == {"75-84", "unscored"}
    assert {row.key for row in result.by["master"]} == {"backend", "(not scored)"}
    assert set(result.by) == {"source", "ats", "score", "master", "location", "work_mode", "query"}


def test_a_query_is_kept_from_the_first_time_a_job_was_seen(conn: sqlite3.Connection) -> None:
    job(conn, 1, query="backend")
    job(conn, 1, query="python")  # the same posting found again by another query
    rows = conn.execute("SELECT query FROM job_sources").fetchall()
    assert [r["query"] for r in rows] == ["backend"]


def test_an_older_database_gains_the_query_column(tmp_path) -> None:  # noqa: ANN001
    old = sqlite3.connect(tmp_path / "old.db")
    old.row_factory = sqlite3.Row
    old.execute(
        """CREATE TABLE job_sources (source TEXT NOT NULL, source_id TEXT NOT NULL, job_id INTEGER NOT NULL,
           url TEXT NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY (source, source_id))"""
    )
    create_schema(old)
    assert "query" in {row[1] for row in old.execute("PRAGMA table_info(job_sources)")}
