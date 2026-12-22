from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from jobbot.db import repo
from jobbot.db.connect import OldDatabase, connect, create_schema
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


def test_a_column_added_by_another_connection_mid_check_is_not_an_error(tmp_path: Path) -> None:
    path = tmp_path / "race.db"
    connect(path).close()

    class StaleCheck(sqlite3.Connection):
        # Sees every column as missing, as a connection does when another one adds it right after the check.
        def execute(self, sql: str, parameters: tuple[object, ...] = ()) -> sqlite3.Cursor:  # type: ignore[override]
            if sql.startswith("PRAGMA table_info"):
                return super().execute("SELECT 1 WHERE 0")
            return super().execute(sql, parameters)

    late = sqlite3.connect(path, factory=StaleCheck)
    create_schema(late)
    late.close()


def test_a_database_from_before_a_column_existed_gets_it(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.execute(
        """CREATE TABLE answers_log (id INTEGER PRIMARY KEY, application_id INTEGER NOT NULL,
           question TEXT NOT NULL, answer TEXT NOT NULL, source TEXT NOT NULL, created_at TEXT NOT NULL)"""
    )
    old.close()
    conn = connect(path)
    assert "run_id" in {row["name"] for row in conn.execute("PRAGMA table_info(answers_log)")}
    conn.close()
    connect(path).close()  # and again: nothing left to add


def test_a_database_with_the_old_statuses_is_refused_not_migrated(tmp_path: Path) -> None:
    path = tmp_path / "old.db"
    old = sqlite3.connect(path)
    old.execute(
        """CREATE TABLE applications (id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL UNIQUE,
           status TEXT NOT NULL, cv_path TEXT, cover_path TEXT, risk_flags_json TEXT NOT NULL DEFAULT '[]',
           submitted_at TEXT, outcome TEXT, stage TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"""
    )
    old.close()
    with pytest.raises(OldDatabase, match="move it away"):
        connect(path)


def test_a_posting_seen_again_is_known_by_its_source_id(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    # As when the rules for fingerprints change after the job was stored.
    conn.execute("UPDATE jobs SET fingerprint = 'from older rules' WHERE id = ?", (job.id,))
    again, created = repo.add_discovered(conn, raw_job)
    assert not created and again.id == job.id
    # It has today's fingerprint now, so the same job on another site is known too.
    other = raw_job.model_copy(update={"source": "seek", "source_id": "9", "url": "https://seek.example/9"})
    assert repo.add_discovered(conn, other)[0].id == job.id


def test_two_companies_may_use_the_same_source_id(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    first, _ = repo.add_discovered(conn, raw_job)  # Workday ids such as R123 are each company's own
    other, created = repo.add_discovered(conn, raw_job.model_copy(update={"company": "Beta"}))
    assert created and other.id != first.id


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


def test_adding_a_known_job_by_hand_fills_what_it_lacked(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    first, _ = repo.add_discovered(conn, raw_job)
    ashby = raw_job.model_copy(
        update={
            "source": "manual",
            "source_id": "ashby-1",
            "location": "AU - Sydney",
            "apply_url": "https://jobs.ashbyhq.com/acme/1/application",
            "description": "Build things. " * 50,
        }
    )
    job, created = repo.add_discovered(conn, ashby, ats=Ats.ASHBY)
    assert not created and job.id == first.id
    assert job.apply_url == ashby.apply_url and job.ats == Ats.ASHBY and job.description == ashby.description
    assert repo.known_job_note(conn, job) == "getting ready; applies via ashby"
    # what the job has is never replaced
    later = raw_job.model_copy(
        update={"source": "manual", "source_id": "9", "apply_url": "https://x.example", "description": "x"}
    )
    again, _ = repo.add_discovered(conn, later, ats=Ats.LEVER)
    assert (again.apply_url, again.ats, again.description) == (job.apply_url, Ats.ASHBY, job.description)


def test_an_easy_apply_job_given_an_ats_link_by_hand_applies_there(
    conn: sqlite3.Connection, raw_job: RawJob
) -> None:
    first, _ = repo.add_discovered(conn, raw_job, ats=Ats.EASY_APPLY)
    link = "https://jobs.lever.co/acme/1"
    by_hand = raw_job.model_copy(update={"source": "manual", "source_id": "l", "apply_url": link})
    job, _ = repo.add_discovered(conn, by_hand, ats=Ats.LEVER)
    assert job.id == first.id and (job.apply_url, job.ats) == (link, Ats.LEVER)


def test_a_known_job_says_where_it_stands(conn: sqlite3.Connection, raw_job: RawJob) -> None:
    job, _ = repo.add_discovered(conn, raw_job)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    evaluation = Evaluation(
        job_id=job.id, score=38, ghost_risk=GhostRisk.LOW, provider="f", prompt_version="1"
    )
    repo.add_evaluation(conn, evaluation)
    repo.transition(conn, app.id, Status.SCORED, actor=Actor.SYSTEM)
    repo.transition(conn, app.id, Status.GATED_OUT, actor=Actor.SYSTEM)
    assert repo.known_job_note(conn, job) == "not a match, score 38"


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
    for target in (Status.SCORED, Status.DRAFTED, Status.READY):
        repo.transition(conn, app.id, target, actor=Actor.SYSTEM)
    done = repo.transition(conn, app.id, Status.SUBMITTED, actor=Actor.HUMAN)
    assert done.submitted_at is not None and done.confirmed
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
