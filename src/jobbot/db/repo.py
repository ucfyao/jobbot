"""Every SQL statement lives here. Callers get and give domain models, never rows."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Collection
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from pathlib import Path
from typing import Any

from jobbot.db.connect import now, transaction
from jobbot.domain import state
from jobbot.domain.fingerprint import fingerprint as make_fingerprint
from jobbot.domain.fingerprint import normalize_company
from jobbot.domain.models import (
    Actor,
    Application,
    ApplyRun,
    Ats,
    Evaluation,
    Event,
    Job,
    Note,
    RawJob,
    Status,
)
from jobbot.domain.state import WORDS


class Stage(StrEnum):
    """Pipeline stages that pick their work from the database."""

    ENRICH = "enrich"
    SCORE = "score"
    DRAFT = "draft"
    APPROVE = "approve"
    COVER = "cover"
    APPLY = "apply"


# ── Row mapping ──────────────────────────────────────────────────────────────


def _dt(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def _job(row: sqlite3.Row) -> Job:
    data = dict(row)
    for key in ("posted_at", "discovered_at", "enriched_at", "closed_at"):
        data[key] = _dt(data[key])
    return Job.model_validate(data)


def _application(row: sqlite3.Row) -> Application:
    data = dict(row)
    data["risk_flags"] = json.loads(data.pop("risk_flags_json"))
    for key in ("submitted_at", "created_at", "updated_at", "filling_since"):
        data[key] = _dt(data[key])
    data["confirmed"] = bool(data["confirmed"])
    for key in ("cv_path", "cover_path"):
        data[key] = Path(data[key]) if data[key] else None
    return Application.model_validate(data)


# ── Jobs ─────────────────────────────────────────────────────────────────────


def _listed_before(conn: sqlite3.Connection, raw: RawJob) -> sqlite3.Row | None:
    """The job this source gave under the same id, if the company is the same: some ids (Workday's R123)
    are only unique within a company."""
    row = conn.execute(
        """SELECT j.* FROM job_sources s JOIN jobs j ON j.id = s.job_id
           WHERE s.source = ? AND s.source_id = ?""",
        (raw.source, raw.source_id),
    ).fetchone()
    same = row is not None and normalize_company(row["company"]) == normalize_company(raw.company)
    return row if same else None


def add_discovered(
    conn: sqlite3.Connection, raw: RawJob, *, ats: Ats = Ats.UNKNOWN, query: str | None = None
) -> tuple[Job, bool]:
    """Store a job found by a source. Returns (job, created).

    A posting its source listed before is known by the source's id, whatever became of the fingerprint
    (its rules change, a title is edited); any other job is known by fingerprint. A known job gains a new
    source row; added by hand, it also gains whatever it lacked (apply link, ATS, a longer description).
    A new job also gets its application, status `discovered`, and the first event. `query` is the search
    that found it, kept from the first time a source saw it.
    """
    fp = make_fingerprint(raw.company, raw.title, raw.location)
    stamp = now()
    with transaction(conn):
        row = _listed_before(conn, raw)
        if row is not None:  # today's fingerprint, unless another job has it: other sources find it by that
            conn.execute("UPDATE OR IGNORE jobs SET fingerprint = ? WHERE id = ?", (fp, row["id"]))
        else:
            row = conn.execute("SELECT * FROM jobs WHERE fingerprint = ?", (fp,)).fetchone()
        created = row is None
        if created:
            cur = conn.execute(
                """INSERT INTO jobs (fingerprint, platform, url, title, company, location, description,
                   apply_url, ats, salary, work_mode, posted_at, discovered_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    fp,
                    raw.platform,
                    raw.url,
                    raw.title,
                    raw.company,
                    raw.location,
                    raw.description,
                    raw.apply_url,
                    ats,
                    raw.salary,
                    raw.work_mode,
                    raw.posted_at.isoformat() if raw.posted_at else None,
                    stamp,
                ),
            )
            job_id = cur.lastrowid
            app_cur = conn.execute(
                """INSERT INTO applications (job_id, status, created_at, updated_at) VALUES (?, ?, ?, ?)""",
                (job_id, Status.DISCOVERED, stamp, stamp),
            )
            conn.execute(
                """INSERT INTO events (application_id, from_status, to_status, actor, note, created_at)
                   VALUES (?, NULL, ?, ?, ?, ?)""",
                (app_cur.lastrowid, Status.DISCOVERED, Actor.SYSTEM, f"found on {raw.source}", stamp),
            )
        else:
            job_id = row["id"]
        if not created and raw.source == "manual":
            # A job added by hand fills what the first listing lacked (its ATS link, a full JD). Sources
            # found later otherwise leave a known job as the first one gave it.
            # The ATS goes with the link (an Easy Apply job given an Ashby link applies on Ashby).
            conn.execute(
                """UPDATE jobs SET
                   ats = CASE WHEN (apply_url IS NULL AND :link IS NOT NULL)
                                   OR (ats = :unknown AND :ats != :unknown) THEN :ats ELSE ats END,
                   apply_url = COALESCE(apply_url, :link),
                   description = CASE WHEN length(:jd) > length(description) THEN :jd ELSE description END
                   WHERE id = :id""",
                {
                    "link": raw.apply_url,
                    "unknown": Ats.UNKNOWN,
                    "ats": ats,
                    "jd": raw.description,
                    "id": job_id,
                },
            )
        conn.execute(
            """INSERT INTO job_sources (source, source_id, job_id, url, seen_at, query)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (source, source_id) DO UPDATE SET seen_at = excluded.seen_at,
               query = COALESCE(job_sources.query, excluded.query)""",
            (raw.source, raw.source_id, job_id, raw.url, stamp, query),
        )
    job = get_job(conn, int(job_id))  # type: ignore[arg-type]
    assert job is not None
    return job, created


def known_job_note(conn: sqlite3.Connection, job: Job) -> str:
    """Where a job added again already stands, e.g. "not a match, score 38; applies via ashby"."""
    app = application_for_job(conn, job.id)
    parts = [WORDS[app.status].lower() if app else "no application"]
    evaluation = latest_evaluation(conn, job.id)
    if evaluation is not None:
        parts[0] += f", score {evaluation.score}"
    if job.ats != Ats.UNKNOWN:
        parts.append(f"applies via {job.ats.value}")
    return "; ".join(parts)


def get_job(conn: sqlite3.Connection, job_id: int) -> Job | None:
    row = conn.execute("SELECT * FROM jobs WHERE id = ?", (job_id,)).fetchone()
    return _job(row) if row else None


def job_sources(conn: sqlite3.Connection, job_id: int) -> list[dict[str, Any]]:
    rows = conn.execute("SELECT * FROM job_sources WHERE job_id = ? ORDER BY seen_at", (job_id,))
    return [dict(r) for r in rows]


def mark_enriched(
    conn: sqlite3.Connection,
    job_id: int,
    *,
    description: str | None = None,
    apply_url: str | None = None,
    ats: Ats | None = None,
    closed: bool = False,
) -> None:
    stamp = now()
    conn.execute(
        """UPDATE jobs SET description = COALESCE(?, description), apply_url = COALESCE(?, apply_url),
           ats = COALESCE(?, ats), enriched_at = ?, closed_at = CASE WHEN ? THEN ? ELSE closed_at END
           WHERE id = ?""",
        (description, apply_url, ats, stamp, closed, stamp, job_id),
    )


def set_description(conn: sqlite3.Connection, job_id: int, description: str) -> bool:
    """A description pasted for a job jobbot could not read. Never replaces one it has."""
    done = conn.execute(
        "UPDATE jobs SET description = ? WHERE id = ? AND COALESCE(TRIM(description), '') = ''",
        (description, job_id),
    )
    return done.rowcount == 1


def set_apply_target(conn: sqlite3.Connection, job_id: int, apply_url: str, ats: Ats) -> None:
    """Where the job is applied to, once known (e.g. the employer link behind LinkedIn's Apply button)."""
    conn.execute("UPDATE jobs SET apply_url = ?, ats = ? WHERE id = ?", (apply_url, ats, job_id))


def mark_closed(conn: sqlite3.Connection, job_id: int) -> None:
    conn.execute("UPDATE jobs SET closed_at = COALESCE(closed_at, ?) WHERE id = ?", (now(), job_id))


# ── Applications ─────────────────────────────────────────────────────────────


def get_application(conn: sqlite3.Connection, app_id: int) -> Application | None:
    row = conn.execute("SELECT * FROM applications WHERE id = ?", (app_id,)).fetchone()
    return _application(row) if row else None


def application_for_job(conn: sqlite3.Connection, job_id: int) -> Application | None:
    row = conn.execute("SELECT * FROM applications WHERE job_id = ?", (job_id,)).fetchone()
    return _application(row) if row else None


def list_applications(
    conn: sqlite3.Connection, statuses: list[Status] | None = None, limit: int = 500
) -> list[Application]:
    if statuses:
        marks = ",".join("?" * len(statuses))
        rows = conn.execute(
            f"SELECT * FROM applications WHERE status IN ({marks}) ORDER BY updated_at DESC LIMIT ?",
            (*statuses, limit),
        )
    else:
        rows = conn.execute("SELECT * FROM applications ORDER BY updated_at DESC LIMIT ?", (limit,))
    return [_application(r) for r in rows]


def count_by_status(conn: sqlite3.Connection) -> dict[Status, int]:
    rows = conn.execute("SELECT status, COUNT(*) AS n FROM applications GROUP BY status")
    return {Status(r["status"]): r["n"] for r in rows}


_PENDING_SQL: dict[Stage, str] = {
    Stage.ENRICH: "a.status = 'discovered' AND j.enriched_at IS NULL",
    # A job without a description cannot be judged: it waits (e.g. for `jobbot add` with the text).
    Stage.SCORE: "a.status = 'discovered' AND j.enriched_at IS NOT NULL AND j.closed_at IS NULL"
    " AND length(j.description) > 0",
    Stage.DRAFT: "a.status = 'scored'",
    Stage.APPROVE: "a.status = 'drafted'",
    Stage.COVER: "a.status = 'ready' AND a.cover_path IS NULL",
    # A form jobbot could not fill (a captcha, a question only the person can answer, no way to fill that
    # site) is not tried again by itself: it waits until the person asks for it (`pending(only=...)`).
    Stage.APPLY: "a.status = 'ready' AND j.closed_at IS NULL AND COALESCE((SELECT r.result FROM apply_runs r"
    " WHERE r.application_id = a.id ORDER BY r.id DESC LIMIT 1), '') != 'blocked'",
}
# What the person asks for by name: tried again even where jobbot could not fill the form last time.
_ASKED_SQL: dict[Stage, str] = {Stage.APPLY: "a.status = 'ready' AND j.closed_at IS NULL"}


# Jobs the person added by hand come first: they asked for them. Enriching and scoring then take the newest
# postings (more likely still open), drafting the highest scores; the other stages work oldest first.
_MANUAL_FIRST = "EXISTS (SELECT 1 FROM job_sources s WHERE s.job_id = j.id AND s.source = 'manual') DESC"
_LATEST_SCORE = "(SELECT e.score FROM evaluations e WHERE e.job_id = j.id ORDER BY e.id DESC LIMIT 1)"
_NEWEST = f"{_MANUAL_FIRST}, a.created_at DESC, a.id DESC"
_ORDER_SQL: dict[Stage, str] = {
    Stage.ENRICH: _NEWEST,
    Stage.SCORE: _NEWEST,
    Stage.DRAFT: f"{_MANUAL_FIRST}, {_LATEST_SCORE} DESC, a.updated_at, a.id",
}


def pending(
    conn: sqlite3.Connection, stage: Stage, limit: int | None = 100, *, only: Collection[int] | None = None
) -> list[Application]:
    """The applications a stage should work on next, in the stage's order (`_ORDER_SQL`); None: all.
    `only` narrows it to these applications, those of them that wait for the stage."""
    order = _ORDER_SQL.get(stage, "a.updated_at, a.id")
    ids = None if only is None else json.dumps(list(only))
    condition = _PENDING_SQL[stage] if only is None else _ASKED_SQL.get(stage, _PENDING_SQL[stage])
    rows = conn.execute(
        f"""SELECT a.* FROM applications a JOIN jobs j ON j.id = a.job_id
            WHERE {condition} AND (? IS NULL OR a.id IN (SELECT value FROM json_each(?)))
            ORDER BY {order} LIMIT ?""",
        (ids, ids, -1 if limit is None else limit),
    )
    return [_application(r) for r in rows]


# For a query over `applications a` and `jobs j`: a column per stage, whether the application waits for it.
WAITING_COLUMNS = ", ".join(f"({condition}) AS waits_{stage}" for stage, condition in _PENDING_SQL.items())


def waiting_for(row: sqlite3.Row) -> list[str]:
    """The stages a row read with WAITING_COLUMNS waits for."""
    return [stage.value for stage in _PENDING_SQL if row[f"waits_{stage}"]]


def count_pending(conn: sqlite3.Connection, stage: Stage) -> int:
    """How many applications still wait for a stage."""
    row = conn.execute(
        f"""SELECT COUNT(*) FROM applications a JOIN jobs j ON j.id = a.job_id
            WHERE {_PENDING_SQL[stage]}"""
    ).fetchone()
    return row[0]


_EDITABLE = {"cv_path", "cover_path", "risk_flags"}


def update_application(conn: sqlite3.Connection, app_id: int, **fields: Any) -> Application:
    """Change materials. Status changes go through `transition` only."""
    unknown = set(fields) - _EDITABLE
    if unknown:
        raise ValueError(f"not editable here: {sorted(unknown)}")
    columns, values = [], []
    for key, value in fields.items():
        if key == "risk_flags":
            columns.append("risk_flags_json = ?")
            values.append(json.dumps(list(value)))
        else:
            columns.append(f"{key} = ?")
            values.append(str(value) if isinstance(value, Path) else value)
    columns.append("updated_at = ?")
    values.append(now())
    conn.execute(f"UPDATE applications SET {', '.join(columns)} WHERE id = ?", (*values, app_id))
    app = get_application(conn, app_id)
    if app is None:
        raise KeyError(app_id)
    return app


RUN_LASTS = timedelta(hours=6)  # an unfinished run older than this was interrupted


def at_work(conn: sqlite3.Connection, *, dashboard: bool = True) -> bool:
    """Whether a run is going. The dashboard's server knows its own runs, so it asks for the others only
    (`dashboard=False`): one it left unfinished when it was closed is over."""
    since = (datetime.now(UTC) - RUN_LASTS).isoformat(timespec="seconds")
    row = conn.execute(
        """SELECT 1 FROM runs WHERE finished_at IS NULL AND started_at > ?
           AND (? OR trigger != 'dashboard') LIMIT 1""",
        (since, dashboard),
    ).fetchone()
    return row is not None


def filling(since: datetime | None, going: bool) -> bool:
    """Whether jobbot has an application's form open: it opened it `since` (`filling_since`), and a run is
    going (`going`, from `at_work`). A form left open by a run that was killed holds nothing."""
    return going and since is not None and datetime.now(UTC) - since < RUN_LASTS


def start_filling(conn: sqlite3.Connection, app_id: int) -> None:
    """jobbot opens the application's form: the person waits until `stop_filling`."""
    conn.execute("UPDATE applications SET filling_since = ? WHERE id = ?", (now(), app_id))


def stop_filling(conn: sqlite3.Connection, app_id: int) -> None:
    conn.execute("UPDATE applications SET filling_since = NULL WHERE id = ?", (app_id,))


def _set_status(
    conn: sqlite3.Connection,
    app: Application,
    target: Status,
    actor: Actor,
    note: str,
    *,
    confirmed: bool | None = None,
) -> None:
    """The only place a status is written, always with its event and what hangs on it: when it was sent
    (only while it is) and whether that was confirmed (an answer confirms it), what they answered, and the
    interview round. `confirmed`: None keeps it. Call it in a transaction."""
    stamp = now()
    sent_at = app.submitted_at.isoformat() if app.submitted_at else stamp
    sent = target in state.SENT
    if not sent or target in state.ANSWERED:
        confirmed = True
    conn.execute(
        """UPDATE applications SET status = ?, updated_at = ?, submitted_at = ?, outcome = ?,
               round = CASE WHEN ? THEN round ELSE NULL END, confirmed = ?
           WHERE id = ?""",
        (
            target,
            stamp,
            sent_at if sent else None,
            target.value if target in state.ANSWERED else None,
            target in (Status.INTERVIEW, Status.OFFER, Status.REJECTED),  # so an undo finds it again
            app.confirmed if confirmed is None else confirmed,
            app.id,
        ),
    )
    conn.execute(
        """INSERT INTO events (application_id, from_status, to_status, actor, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (app.id, app.status, target, actor, note, stamp),
    )


def _get(conn: sqlite3.Connection, app_id: int) -> Application:
    app = get_application(conn, app_id)
    if app is None:
        raise KeyError(app_id)
    return app


def transition(
    conn: sqlite3.Connection,
    app_id: int,
    target: Status,
    *,
    actor: Actor,
    note: str = "",
    going: bool | None = None,
    confirmed: bool | None = None,
) -> Application:
    """Move an application to `target` if the state machine allows it to `actor`, and record the event
    atomically. `going`: whether a run is going, read from the run history when not given; with
    `filling_since` it says whether jobbot has the form open. `confirmed`: for a send, whether it was."""
    with transaction(conn):
        app = _get(conn, app_id)
        busy = filling(app.filling_since, at_work(conn) if going is None else going)
        state.check(app, target, actor, filling=busy)
        if target == Status.SUBMITTED and actor == Actor.HUMAN:
            confirmed = True  # the person says it went
        _set_status(conn, app, target, actor, note, confirmed=confirmed)
    return _get(conn, app_id)


def decide(
    conn: sqlite3.Connection, app_id: int, decision: str, *, note: str = "", going: bool | None = None
) -> Application:
    """One of the person's decisions by name (`state.DECISIONS`), only from the statuses it is made from."""
    target, sources = state.DECISIONS[decision]
    app = _get(conn, app_id)
    if app.status not in sources:
        raise state.InvalidTransition(app.status, target, [f"{WORDS[app.status]} is not one for {decision}"])
    return transition(conn, app_id, target, actor=Actor.HUMAN, note=note, going=going)


def confirm_sent(conn: sqlite3.Connection, app_id: int, note: str, *, actor: Actor) -> bool:
    """Record that a send went: the page, a receipt email or the person said so. Not a status change, so
    only history. Returns whether it was unconfirmed."""
    with transaction(conn):
        app = _get(conn, app_id)
        if app.status not in state.SENT or app.confirmed:
            return False
        conn.execute("UPDATE applications SET confirmed = 1, updated_at = ? WHERE id = ?", (now(), app_id))
        log_event(conn, app_id, note, actor=actor)
    return True


def log_event(conn: sqlite3.Connection, app_id: int, note: str, *, actor: Actor) -> None:
    """Record something that happened to an application without changing its status (a CV edited by
    hand, a new interview round), so it shows in the history."""
    conn.execute(
        """INSERT INTO events (application_id, from_status, to_status, actor, note, created_at)
           SELECT id, status, status, ?, ?, ? FROM applications WHERE id = ?""",
        (actor, note, now(), app_id),
    )


def set_round(conn: sqlite3.Connection, app_id: int, round_: str, *, note: str | None) -> None:
    """Set the interview round. With a note, record it as an event: a move between rounds is not a
    status change, so `transition` writes nothing for it."""
    with transaction(conn):
        app = _get(conn, app_id)
        if app.status != Status.INTERVIEW:
            raise state.InvalidTransition(app.status, Status.INTERVIEW, ["only an interview has a round"])
        conn.execute(
            "UPDATE applications SET round = ?, updated_at = ? WHERE id = ?", (round_, now(), app_id)
        )
        if note is not None:
            log_event(conn, app_id, note, actor=Actor.HUMAN)


def undo(conn: sqlite3.Connection, app_id: int, *, note: str, event_id: int | None = None) -> Application:
    """Take back an application's latest status change, if `state.undo_target` allows it. Events that kept
    the status since (an edit, a round) do not stand in the way. `event_id`: the change an email made,
    which must still be the latest change.

    History stays a straight line: the undo is itself recorded."""
    with transaction(conn):
        app = _get(conn, app_id)
        last = state.latest_change(events_for(conn, app_id))
        if event_id is not None and (last is None or last.id != event_id):
            raise ValueError("the application has moved on since: change its status by hand")
        target = state.undo_target(last, from_mail=event_id is not None)
        if target is None:
            raise ValueError("the latest change cannot be taken back")
        _set_status(conn, app, target, Actor.HUMAN, note)
    return _get(conn, app_id)


def last_try(conn: sqlite3.Connection, app_id: int) -> ApplyRun | None:
    """The latest go at the application's form."""
    runs = apply_runs_for(conn, app_id)
    return runs[-1] if runs else None


def events_for(conn: sqlite3.Connection, app_id: int) -> list[Event]:
    rows = conn.execute("SELECT * FROM events WHERE application_id = ? ORDER BY id", (app_id,))
    return [Event.model_validate({**dict(r), "created_at": _dt(r["created_at"])}) for r in rows]


def add_note(conn: sqlite3.Connection, app_id: int, text: str) -> Note:
    stamp = now()
    cur = conn.execute(
        "INSERT INTO notes (application_id, text, created_at) VALUES (?, ?, ?)", (app_id, text, stamp)
    )
    return Note.model_validate(
        {"id": cur.lastrowid, "application_id": app_id, "text": text, "created_at": stamp}
    )


def notes_for(conn: sqlite3.Connection, app_id: int) -> list[Note]:
    """Newest first."""
    rows = conn.execute("SELECT * FROM notes WHERE application_id = ? ORDER BY id DESC", (app_id,))
    return [Note.model_validate({**dict(r), "created_at": _dt(r["created_at"])}) for r in rows]


def edit_note(conn: sqlite3.Connection, app_id: int, note_id: int, text: str) -> Note | None:
    """The note keeps its place in time: it says when it was written, not when it was corrected."""
    conn.execute("UPDATE notes SET text = ? WHERE id = ? AND application_id = ?", (text, note_id, app_id))
    return next((note for note in notes_for(conn, app_id) if note.id == note_id), None)


def delete_note(conn: sqlite3.Connection, app_id: int, note_id: int) -> bool:
    done = conn.execute("DELETE FROM notes WHERE id = ? AND application_id = ?", (note_id, app_id))
    return done.rowcount == 1


# ── Evaluations ──────────────────────────────────────────────────────────────


def add_evaluation(conn: sqlite3.Connection, ev: Evaluation) -> int:
    cur = conn.execute(
        """INSERT INTO evaluations (job_id, score, ghost_risk, reasons_json, master, provider,
           prompt_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            ev.job_id,
            ev.score,
            ev.ghost_risk,
            json.dumps(ev.reasons),
            ev.master,
            ev.provider,
            ev.prompt_version,
            now(),
        ),
    )
    return int(cur.lastrowid or 0)


def latest_evaluation(conn: sqlite3.Connection, job_id: int) -> Evaluation | None:
    row = conn.execute(
        "SELECT * FROM evaluations WHERE job_id = ? ORDER BY id DESC LIMIT 1", (job_id,)
    ).fetchone()
    if row is None:
        return None
    data = dict(row)
    data["reasons"] = json.loads(data.pop("reasons_json"))
    data["created_at"] = _dt(data["created_at"])
    return Evaluation.model_validate(data)


# ── Apply runs and answers ───────────────────────────────────────────────────


def record_apply_run(conn: sqlite3.Connection, run: ApplyRun) -> int:
    cur = conn.execute(
        """INSERT INTO apply_runs (application_id, applier, result, reason, steps, trace_dir, screenshot,
           created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            run.application_id,
            run.applier,
            run.result,
            run.reason,
            run.steps,
            str(run.trace_dir) if run.trace_dir else None,
            str(run.screenshot) if run.screenshot else None,
            now(),
        ),
    )
    return int(cur.lastrowid or 0)


def apply_runs_for(conn: sqlite3.Connection, app_id: int) -> list[ApplyRun]:
    rows = conn.execute("SELECT * FROM apply_runs WHERE application_id = ? ORDER BY id", (app_id,))
    return [ApplyRun.model_validate({**dict(r), "created_at": _dt(r["created_at"])}) for r in rows]


def log_answer(
    conn: sqlite3.Connection,
    app_id: int,
    question: str,
    answer: str,
    source: str,
    run_id: int | None = None,
) -> None:
    conn.execute(
        """INSERT INTO answers_log (application_id, question, answer, source, created_at, run_id)
           VALUES (?, ?, ?, ?, ?, ?)""",
        (app_id, question, answer, source, now(), run_id),
    )


def answers_for_run(conn: sqlite3.Connection, run_id: int) -> list[tuple[str, str, str]]:
    """(question, answer, source) put in the form on one apply run, in the order given."""
    rows = conn.execute(
        "SELECT question, answer, source FROM answers_log WHERE run_id = ? ORDER BY id", (run_id,)
    )
    return [(r["question"], r["answer"], r["source"]) for r in rows]


# ── Quota ────────────────────────────────────────────────────────────────────


def quota_add(
    conn: sqlite3.Connection,
    day: str,
    stage: str,
    provider: str,
    *,
    calls: int = 1,
    turns: int = 0,
    limit_hit: bool = False,
) -> None:
    conn.execute(
        """INSERT INTO quota_ledger (day, stage, provider, calls, turns, limit_hit) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (day, stage, provider) DO UPDATE SET calls = calls + excluded.calls,
           turns = turns + excluded.turns, limit_hit = MAX(limit_hit, excluded.limit_hit)""",
        (day, stage, provider, calls, turns, int(limit_hit)),
    )


def quota_used(conn: sqlite3.Connection, day: str, stage: str | None = None) -> dict[str, int]:
    """Calls, turns and whether a limit was hit on `day`, for one stage or all."""
    sql = """SELECT COALESCE(SUM(calls), 0), COALESCE(SUM(turns), 0), COALESCE(MAX(limit_hit), 0)
             FROM quota_ledger WHERE day = ?"""
    params: tuple[Any, ...] = (day,)
    if stage:
        sql += " AND stage = ?"
        params = (day, stage)
    calls, turns, hit = conn.execute(sql, params).fetchone()
    return {"calls": calls, "turns": turns, "limit_hit": hit}


def calls_by_stage(conn: sqlite3.Connection, day: str) -> dict[str, tuple[int, bool]]:
    """Each stage's calls on `day`, and whether one of them hit the subscription limit."""
    rows = conn.execute(
        "SELECT stage, SUM(calls), MAX(limit_hit) FROM quota_ledger WHERE day = ? GROUP BY stage", (day,)
    )
    return {stage: (int(calls), bool(hit)) for stage, calls, hit in rows}


# ── Companies ────────────────────────────────────────────────────────────────


def mark_company(conn: sqlite3.Connection, company: str, decision: str) -> None:
    conn.execute(
        """INSERT INTO companies_seen (company_norm, company, decision, last_seen_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (company_norm) DO UPDATE SET decision = excluded.decision,
           last_seen_at = excluded.last_seen_at""",
        (normalize_company(company), company, decision, now()),
    )


def company_decision(conn: sqlite3.Connection, company: str) -> str | None:
    row = conn.execute(
        "SELECT decision FROM companies_seen WHERE company_norm = ?", (normalize_company(company),)
    ).fetchone()
    return row["decision"] if row else None
