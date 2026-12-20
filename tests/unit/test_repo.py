from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from jobbot.db import repo
from jobbot.db.connect import connect, create_schema
from jobbot.domain.models import Actor, ApplyRun, Ats, Evaluation, GhostRisk, RawJob, Status
from jobbot.domain.state import InvalidTransition


def test_schema_is_idempotent_and_keeps_data(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    repo.add_discovered(conn, raw_job)
    create_schema(conn)
    assert len(repo.list_applications(conn)) == 1


def test_reopening_a_file_database_keeps_data(tmp_path: Path, raw_job: RawJob) -> None:
    path = tmp_path / "x" / "jobbot.db"
    db = connect(path)
    assert db.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    repo.add_discovered(db, raw_job)
    db.close()
    again = connect(path)
    assert len(repo.list_applications(again)) == 1
    again.close()


def test_a_database_from_before_a_column_existed_gets_it(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.execute(
        """CREATE TABLE applications (id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL UNIQUE,
           status TEXT NOT NULL, cv_path TEXT, cover_path TEXT, risk_flags_json TEXT NOT NULL DEFAULT '[]',
           submitted_at TEXT, outcome TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"""
    )
    old.close()
    conn = connect(path)
    assert "stage" in {row["name"] for row in conn.execute("PRAGMA table_info(applications)")}
    conn.close()
    connect(path).close()  # and again: nothing left to add


def test_new_job_creates_application_and_event(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, created = repo.add_discovered(conn, raw_job)
    assert created
    app = repo.application_for_job(conn, job.id)
    assert app is not None and app.status == Status.DISCOVERED
    events = repo.events_for(conn, app.id)
    assert [(e.from_status, e.to_status) for e in events] == [(None, Status.DISCOVERED)]


def test_same_job_from_another_source_is_merged(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    first, _ = repo.add_discovered(conn, raw_job)
    other = raw_job.model_copy(
        update={
            "source": "seek",
            "source_id": "123",
            "company": "ACME",
            "title": "Senior Software Engineer",
            "location": "Sydney NSW",
            "url": "https://www.seek.com.au/job/123",
        }
    )
    second, created = repo.add_discovered(conn, other)
    assert not created and second.id == first.id
    assert {s["source"] for s in repo.job_sources(conn, first.id)} == {"linkedin", "seek"}
    assert len(repo.list_applications(conn)) == 1


def test_seeing_a_source_again_only_refreshes_it(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    repo.add_discovered(conn, raw_job)
    assert len(repo.job_sources(conn, job.id)) == 1


def test_pending_follows_the_pipeline(conn: sqlite3.Connection, raw_job: RawJob, tmp_path: Path) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    assert [a.id for a in repo.pending(conn, repo.Stage.ENRICH)] == [app.id]
    assert repo.pending(conn, repo.Stage.SCORE) == []

    repo.mark_enriched(conn, job.id, apply_url="https://boards.greenhouse.io/acme/jobs/1", ats=Ats.GREENHOUSE)
    assert repo.pending(conn, repo.Stage.ENRICH) == []
    assert [a.id for a in repo.pending(conn, repo.Stage.SCORE)] == [app.id]
    enriched = repo.get_job(conn, job.id)
    assert enriched is not None and enriched.ats == Ats.GREENHOUSE and enriched.description == "Build things."

    repo.transition(conn, app.id, Status.SCORED, actor=Actor.SYSTEM)
    assert [a.id for a in repo.pending(conn, repo.Stage.DRAFT)] == [app.id]

    repo.update_application(conn, app.id, cv_path=tmp_path / "cv.pdf", risk_flags=["no Kafka"])
    repo.transition(conn, app.id, Status.DRAFTED, actor=Actor.SYSTEM)
    repo.transition(conn, app.id, Status.READY, actor=Actor.HUMAN, note="looks good")
    assert [a.id for a in repo.pending(conn, repo.Stage.COVER)] == [app.id]
    assert [a.id for a in repo.pending(conn, repo.Stage.APPLY)] == [app.id]

    current = repo.get_application(conn, app.id)
    assert current is not None and current.risk_flags == ["no Kafka"]


def _discovered(
    conn: sqlite3.Connection, raw_job: RawJob, n: int, source: str = "linkedin", *, enriched: bool = True
) -> int:
    job, _ = repo.add_discovered(
        conn, raw_job.model_copy(update={"source": source, "source_id": str(n), "company": f"Co {n}"})
    )
    if enriched:
        repo.mark_enriched(conn, job.id)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    conn.execute(
        "UPDATE applications SET created_at = ?, updated_at = ? WHERE id = ?",
        (f"2026-12-{n:02}",) * 2 + (app.id,),
    )
    return app.id


def test_scoring_takes_hand_added_jobs_then_the_newest(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    manual = _discovered(conn, raw_job, 1, source="manual")
    old, new = _discovered(conn, raw_job, 2), _discovered(conn, raw_job, 3)
    assert [a.id for a in repo.pending(conn, repo.Stage.SCORE)] == [manual, new, old]


def test_enriching_takes_hand_added_jobs_then_the_newest(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    manual = _discovered(conn, raw_job, 1, source="manual", enriched=False)
    old, new = _discovered(conn, raw_job, 2, enriched=False), _discovered(conn, raw_job, 3, enriched=False)
    assert [a.id for a in repo.pending(conn, repo.Stage.ENRICH)] == [manual, new, old]
    assert [a.id for a in repo.pending(conn, repo.Stage.ENRICH, limit=None)] == [manual, new, old]
    assert repo.count_pending(conn, repo.Stage.ENRICH) == 3


def test_drafting_takes_hand_added_jobs_then_the_highest_score(
    conn: sqlite3.Connection, raw_job: RawJob
) -> None:
    ids = {}
    for n, source, score in [
        (1, "linkedin", 72),
        (2, "linkedin", 90),
        (3, "manual", 71),
        (4, "linkedin", 80),
    ]:
        app_id = _discovered(conn, raw_job, n, source=source)
        app = repo.get_application(conn, app_id)
        assert app is not None
        repo.add_evaluation(
            conn,
            Evaluation(
                job_id=app.job_id, score=score, ghost_risk=GhostRisk.LOW, provider="fake", prompt_version="1"
            ),
        )
        repo.transition(conn, app_id, Status.SCORED, actor=Actor.SYSTEM)
        ids[n] = app_id
    assert [a.id for a in repo.pending(conn, repo.Stage.DRAFT)] == [ids[3], ids[2], ids[4], ids[1]]


def test_closed_jobs_are_not_scored(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    repo.mark_enriched(conn, job.id, closed=True)
    assert repo.pending(conn, repo.Stage.SCORE) == []


def test_illegal_transition_changes_nothing(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    with pytest.raises(InvalidTransition):
        repo.transition(conn, app.id, Status.SUBMITTED, actor=Actor.HUMAN)
    after = repo.get_application(conn, app.id)
    assert after is not None and after.status == Status.DISCOVERED
    assert len(repo.events_for(conn, app.id)) == 1


def test_submitted_sets_timestamp(conn: sqlite3.Connection, raw_job: RawJob, tmp_path: Path) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    repo.update_application(conn, app.id, cv_path=tmp_path / "cv.pdf")
    for target in (Status.SCORED, Status.DRAFTED, Status.READY, Status.FILLING, Status.AWAITING_SUBMIT):
        repo.transition(conn, app.id, target, actor=Actor.SYSTEM)
    done = repo.transition(conn, app.id, Status.SUBMITTED, actor=Actor.HUMAN)
    assert done.submitted_at is not None
    assert repo.count_by_status(conn) == {Status.SUBMITTED: 1}


def test_status_is_not_editable_directly(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    with pytest.raises(ValueError, match="not editable"):
        repo.update_application(conn, app.id, status="submitted")


def test_evaluations_keep_history(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    for score in (60, 82):
        repo.add_evaluation(
            conn,
            Evaluation(
                job_id=job.id,
                score=score,
                ghost_risk=GhostRisk.LOW,
                reasons=["fit"],
                master="fullstack",
                provider="fake",
                prompt_version="score@1",
            ),
        )
    latest = repo.latest_evaluation(conn, job.id)
    assert latest is not None and latest.score == 82 and latest.master == "fullstack"


def test_apply_runs_and_answers(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    repo.record_apply_run(
        conn, ApplyRun(application_id=app.id, applier="easy_apply", result="dry_run", steps=4)
    )
    repo.log_answer(conn, app.id, "Notice period?", "2 weeks", "config")
    runs = repo.apply_runs_for(conn, app.id)
    assert [(r.applier, r.result, r.steps) for r in runs] == [("easy_apply", "dry_run", 4)]


def test_quota_accumulates_per_day_and_stage(conn: sqlite3.Connection) -> None:
    repo.quota_add(conn, "2026-12-19", "score", "claude")
    repo.quota_add(conn, "2026-12-19", "score", "claude", turns=3)
    repo.quota_add(conn, "2026-12-19", "draft", "claude", limit_hit=True)
    assert repo.quota_used(conn, "2026-12-19", "score") == {"calls": 2, "turns": 3, "limit_hit": 0}
    assert repo.quota_used(conn, "2026-12-19") == {"calls": 3, "turns": 3, "limit_hit": 1}
    assert repo.quota_used(conn, "2026-12-20") == {"calls": 0, "turns": 0, "limit_hit": 0}


def test_company_memory_uses_normalized_name(conn: sqlite3.Connection) -> None:
    repo.mark_company(conn, "Acme Pty Ltd", "gated_out")
    assert repo.company_decision(conn, "ACME") == "gated_out"
    assert repo.company_decision(conn, "Other") is None
