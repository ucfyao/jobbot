# tests/unit/test_run_log.py
from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta

from jobbot.db import run_log
from jobbot.db.run_log import RunLog
from jobbot.pipeline import progress

NOW = datetime(2026, 12, 21, 7, tzinfo=UTC)


def a_run(conn: sqlite3.Connection) -> RunLog:
    conn.execute(
        "INSERT INTO jobs (fingerprint, platform, url, title, company, discovered_at)"
        " VALUES ('f', 'linkedin', 'u', 'Engineer', 'AWS', ?)",
        (NOW.isoformat(),),
    )
    conn.execute(
        "INSERT INTO applications (job_id, status, created_at, updated_at) VALUES (1, 'new', ?, ?)",
        (NOW.isoformat(), NOW.isoformat()),
    )
    log = RunLog.start(conn, "run", "run discover score", "schedule", now=NOW)
    with progress.reporting(log):
        progress.stage_start("find_jobs")
        progress.expect("find_jobs", 2)
        progress.item("find_jobs", "ok", "'engineer': 3 found, 2 new", label="linkedin")
        progress.item("find_jobs", "error", "'developer': bot-check", label="linkedin")
        progress.stage_end("find_jobs", "2 new postings", errors=["linkedin: bot-check"])
        progress.stage_start("score_jobs")
        progress.item("score_jobs", "busy", "scoring", application_id=1, label="AWS · Engineer")
    return log


def test_a_run_is_kept_with_its_stages_and_log(conn: sqlite3.Connection) -> None:
    log = a_run(conn)
    assert log.current is not None and log.current.text == "scoring"  # live only
    stages = {s.stage: s for s in log.stages}
    assert (stages["find_jobs"].state, stages["find_jobs"].done, stages["find_jobs"].total) == ("done", 2, 2)
    assert stages["find_jobs"].errors == ["linkedin: bot-check"] and stages["score_jobs"].state == "running"
    with progress.reporting(log):
        progress.item("score_jobs", "ok", "72 → draft", application_id=1, label="AWS · Engineer")
        progress.stage_end("score_jobs", "1 scored")
    log.finish(summary="1 to review", now=NOW + timedelta(minutes=4))
    assert log.current is None

    [summary] = run_log.list_runs(conn, now=NOW)
    assert (summary["kind"], summary["trigger"], summary["outcome"]) == ("run", "schedule", "ok")
    assert summary["summary"] == "1 to review" and summary["finished_at"] is not None
    assert [s["stage"] for s in summary["stages"]] == ["find_jobs", "score_jobs"]
    detail = run_log.get_run(conn, summary["id"], now=NOW)
    assert detail is not None
    texts = [(e["kind"], e["result"], e["text"]) for e in detail["events"]]
    assert ("item", "busy", "scoring") not in texts  # the item in progress is not stored
    assert texts[-2:] == [("item", "ok", "72 → draft"), ("end", "ok", "1 scored")]
    assert detail["events"][-2]["application_id"] == 1 and detail["events"][-2]["label"] == "AWS · Engineer"


def test_an_error_or_a_stop_is_the_runs_outcome(conn: sqlite3.Connection) -> None:
    failed = RunLog.start(conn, "apply", "apply", "dashboard", now=NOW)
    failed.finish(error="RuntimeError: browser crashed", now=NOW)
    stopped = RunLog.start(conn, "run", "run score", "cli", now=NOW)
    with progress.reporting(stopped):
        progress.stage_end("score_jobs", "3 scored", stopped="quota reached")
    stopped.finish(now=NOW)
    outcomes = {r["id"]: (r["outcome"], r["error"], r["summary"]) for r in run_log.list_runs(conn, now=NOW)}
    assert outcomes[failed.run_id] == ("error", "RuntimeError: browser crashed", "")
    assert outcomes[stopped.run_id] == ("stopped", None, "done: 3 scored")


def test_an_unfinished_dashboard_run_is_interrupted_unless_it_is_the_running_task(
    conn: sqlite3.Connection,
) -> None:
    log = RunLog.start(conn, "run", "run", "dashboard", now=NOW)
    assert run_log.list_runs(conn, now=NOW + timedelta(minutes=1))[0]["outcome"] == "interrupted"
    assert run_log.list_runs(conn, running=log.run_id, now=NOW)[0]["outcome"] == "running"


def test_an_unfinished_run_is_running_for_a_while_then_interrupted(conn: sqlite3.Connection) -> None:
    log = RunLog.start(conn, "run", "run", "cli", now=NOW)
    assert run_log.list_runs(conn, now=NOW + timedelta(hours=1))[0]["outcome"] == "running"
    assert run_log.list_runs(conn, now=NOW + timedelta(hours=7))[0]["outcome"] == "interrupted"
    assert (
        run_log.list_runs(conn, running=log.run_id, now=NOW + timedelta(hours=7))[0]["outcome"] == "running"
    )


def test_old_runs_are_dropped_when_a_new_one_starts(conn: sqlite3.Connection) -> None:
    old = RunLog.start(conn, "run", "old", "cli", now=NOW - timedelta(days=100))
    with progress.reporting(old):
        progress.item("check_replies", "info", "x")
    old.finish(now=NOW - timedelta(days=100))
    RunLog.start(conn, "run", "new", "cli", now=NOW)
    assert [r["label"] for r in run_log.list_runs(conn, now=NOW)] == ["new"]
    assert conn.execute("SELECT COUNT(*) FROM run_log").fetchone()[0] == 0


def test_history_pages_from_newest(conn: sqlite3.Connection) -> None:
    ids = [
        RunLog.start(conn, "run", f"run {n}", "cli", now=NOW + timedelta(minutes=n)).run_id for n in range(3)
    ]
    assert [r["id"] for r in run_log.list_runs(conn, limit=2, now=NOW)] == [ids[2], ids[1]]
    assert [r["id"] for r in run_log.list_runs(conn, before=ids[1], now=NOW)] == [ids[0]]
    assert run_log.get_run(conn, 999) is None


def test_a_run_keeps_at_most_so_many_events(conn: sqlite3.Connection, monkeypatch) -> None:  # noqa: ANN001
    monkeypatch.setattr(run_log, "MAX_EVENTS", 3)
    log = RunLog.start(conn, "run", "run", "cli", now=NOW)
    with progress.reporting(log):
        for n in range(5):
            progress.item("read_postings", "ok", f"job {n}")
    texts = [e.text for e in log.events]
    assert texts == ["job 0", "job 1", "job 2", "more events than the log keeps: the rest are not shown"]
    assert {s.stage: s.done for s in log.stages} == {}  # no start event: no stage to count against


def test_a_failed_stage_makes_the_run_an_error_but_keeps_its_summary(conn: sqlite3.Connection) -> None:
    log = RunLog.start(conn, "run", "run", "cli", now=NOW)
    with progress.reporting(log):
        progress.stage_end("read_postings", "crashed", errors=["boom"], failed=True)
    log.finish(now=NOW)
    [run] = run_log.list_runs(conn, now=NOW)
    assert (run["outcome"], run["summary"], run["error"]) == ("error", "done: crashed", None)


def test_a_capped_runs_summary_is_not_the_cap_warning(conn: sqlite3.Connection, monkeypatch) -> None:  # noqa: ANN001
    monkeypatch.setattr(run_log, "MAX_EVENTS", 2)
    log = RunLog.start(conn, "run", "run", "cli", now=NOW)
    with progress.reporting(log):
        progress.stage_start("read_postings")
        for n in range(4):
            progress.item("read_postings", "ok", f"job {n}")
        progress.stage_end("read_postings", "4 enriched")
    log.finish(now=NOW)
    assert [s.state for s in log.stages] == ["done"]
    [run] = run_log.list_runs(conn, now=NOW)
    assert run["summary"] == "done: 4 enriched"
    assert run["stages"][0]["state"] == "done"  # saved though the log was full


def test_current_is_cleared_by_its_own_stage_only(conn: sqlite3.Connection) -> None:
    log = RunLog.start(conn, "run", "run", "cli", now=NOW)
    with progress.reporting(log):
        progress.stage_start("score_jobs")
        progress.item("score_jobs", "busy", "scoring", application_id=1)
        progress.item("tailor_cvs", "ok", "drafted", application_id=1)
        assert log.current is not None
        progress.stage_end("score_jobs", "done")
    assert log.current is None


def test_an_interrupted_run_past_retention_is_deleted(conn: sqlite3.Connection) -> None:
    RunLog.start(conn, "run", "stuck", "cli", now=NOW - timedelta(days=100))
    RunLog.start(conn, "run", "new", "cli", now=NOW)
    assert [r["label"] for r in run_log.list_runs(conn, now=NOW)] == ["new"]
