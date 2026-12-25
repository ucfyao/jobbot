"""The local dashboard: a FastAPI backend serving the database to the React app in webapp/.
It listens on 127.0.0.1 only and has no auth; the page polls.

What it can change is what the person decides: review drafts, record news, start a run, and start
an apply whose every send waits for a click in the browser (dry run unless asked otherwise).
"""

from __future__ import annotations

import asyncio
import sqlite3
import sys
from collections.abc import Callable, Iterator
from contextlib import contextmanager, suppress
from datetime import date, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from jobbot import paths
from jobbot.apply.base import Filled
from jobbot.db import repo
from jobbot.db.connect import connect
from jobbot.domain import state
from jobbot.domain.models import Actor, ApplyRun, Note, Platform, Status
from jobbot.domain.stages import Stage
from jobbot.domain.state import InvalidTransition
from jobbot.pipeline import progress
from jobbot.render.cv_markdown import NotACv, from_markdown, to_markdown
from jobbot.server.config import ConfigDir, InUse, Invalid, Sensitive, explanations
from jobbot.server.contracts import (
    Account,
    Added,
    AddJob,
    ApplyTry,
    Board,
    BoardCard,
    BoardLane,
    ConfigFileInfo,
    ConfigSave,
    ConfigSaved,
    ConfigText,
    ConfigUndo,
    ConfigView,
    CoverSave,
    CvImported,
    CvSave,
    Decision,
    DecisionAnswer,
    DescriptionSave,
    DraftRequest,
    GivenAnswer,
    JobDetail,
    JobPage,
    JobSummary,
    LaneMove,
    MailAccount,
    MailClient,
    MailConfirm,
    MailItem,
    MailView,
    Moved,
    NoteIn,
    OutcomeChange,
    Overview,
    RedraftRequest,
    ReviewDecision,
    RunDetail,
    RunRequest,
    RunSummary,
    ScheduleRequest,
    ScheduleView,
    SearchSuggestion,
    SetupView,
    StatesView,
    StatsView,
    TaskState,
    TextDraft,
    UsageView,
    ValueSave,
)
from jobbot.server.tasks import Busy, Task, Tasks
from jobbot.server.usage import stopped, usage_view
from jobbot.settings import ConfigError, Settings, load_settings

if TYPE_CHECKING:
    from jobbot.facts.readiness import Facts
    from jobbot.llm.client import LLM

SORTS = {
    "updated": "a.updated_at DESC",
    "discovered": "j.discovered_at DESC",
    "score": "e.score IS NULL, e.score DESC, a.updated_at DESC",
    "company": "j.company COLLATE NOCASE, j.title COLLATE NOCASE",
    # The sent ones: the furthest along first, those that are over last.
    "progress": """CASE a.status WHEN 'offer' THEN 0 WHEN 'interview' THEN 1 WHEN 'replied' THEN 2
        WHEN 'submitted' THEN 3 WHEN 'ghosted' THEN 4 WHEN 'rejected' THEN 5 ELSE 6 END,
        a.submitted_at DESC, a.id DESC""",
}

_LIST_SQL = f"""
SELECT a.id AS application_id, a.status, a.risk_flags_json, a.updated_at, a.cv_path, a.cover_path,
       a.outcome, a.round, a.confirmed, a.filling_since, a.submitted_at, j.*, e.score, e.ghost_risk,
       e.reasons_json, e.master,
       (SELECT text FROM notes WHERE application_id = a.id ORDER BY id DESC LIMIT 1) AS last_note,
       (SELECT CASE WHEN r.result = 'blocked' THEN COALESCE(NULLIF(r.reason, ''), 'stopped') END
        FROM apply_runs r WHERE r.application_id = a.id ORDER BY r.id DESC LIMIT 1) AS stuck,
       {repo.WAITING_COLUMNS}
FROM applications a
JOIN jobs j ON j.id = a.job_id
LEFT JOIN evaluations e ON e.id = (SELECT MAX(id) FROM evaluations WHERE job_id = j.id)
"""


HOST = "127.0.0.1"  # this computer only: the dashboard has no sign-in


def default_static() -> Path | None:
    built = paths.PROJECT_ROOT / "webapp" / "dist"
    return built if (built / "index.html").is_file() else None


def create_app(settings: Settings, static: Path | None = None, config_dir: Path | None = None) -> FastAPI:
    api = FastAPI(title="jobbot")
    tasks = Tasks(lambda: settings.data.db)
    api.state.tasks = tasks
    folder = config_dir or paths.config_dir()

    def saved(name: str) -> None:
        # Handlers read `settings` when they run, so a saved settings.yaml applies from the next request.
        nonlocal settings
        # profile.yaml counts too: the place to search in may come from it.
        if name in ("settings.yaml", "profile.yaml"):
            with suppress(ConfigError):  # settings.yaml is broken: a run says so before it starts
                settings = load_settings(folder)

    config = ConfigDir(folder, on_saved=saved)
    connect(settings.data.db).close()  # the schema is brought up to date here, once, not on every request

    @contextmanager
    def db() -> Iterator[sqlite3.Connection]:
        conn = connect(settings.data.db, migrate=False)
        try:
            yield conn
        finally:
            conn.close()

    # ── Reading ──────────────────────────────────────────────────────────────

    @api.get("/api/status")
    def status() -> Overview:
        with db() as conn:
            counts = repo.count_by_status(conn)
            calls = repo.calls_by_stage(conn, date.today().isoformat())
            limits = stopped(conn)
            waiting = repo.waiting(conn)
        return Overview(
            by_status={str(s): n for s, n in counts.items()},
            calls_today={stage: n for stage, (n, _) in calls.items()},
            caps=settings.daily_calls,
            stopped=limits,
            waiting=waiting,
        )

    @api.get("/api/usage")
    def model_usage() -> UsageView:
        with db() as conn:
            return usage_view(settings, conn)

    @api.post("/api/usage/refresh")
    async def refresh_usage() -> UsageView:
        """Ask Codex what is used of its subscription, which calls no model. Claude says so with its calls."""
        from jobbot.llm.client import LLM
        from jobbot.llm.provider import ProviderError

        with db() as conn:
            llm = LLM(settings, conn)
            try:
                llm.quota.learn("codex", await llm.providers["codex"].limits())
            except ProviderError as error:
                raise HTTPException(502, f"Codex did not say: {str(error)[:200]}") from error
            return usage_view(settings, conn)

    @api.get("/api/jobs")
    def jobs(
        status: Annotated[list[Status] | None, Query()] = None,
        platform: Annotated[list[Platform] | None, Query()] = None,
        min_score: int | None = None,
        q: str = "",
        sort: Literal["updated", "discovered", "score", "company", "progress"] = "updated",
        page: Annotated[int, Query(ge=1)] = 1,
        page_size: Annotated[int, Query(ge=1, le=200)] = 50,
    ) -> JobPage:
        where, params = ["1 = 1"], []
        if status:
            where.append(f"a.status IN ({','.join('?' * len(status))})")
            params += [str(s) for s in status]
        if platform:
            where.append(f"j.platform IN ({','.join('?' * len(platform))})")
            params += [str(p) for p in platform]
        if min_score is not None:
            where.append("e.score >= ?")
            params.append(min_score)
        if q.strip():
            where.append("(j.company LIKE ? OR j.title LIKE ? OR j.location LIKE ?)")
            params += [f"%{q.strip()}%"] * 3
        clause = " WHERE " + " AND ".join(where)
        with db() as conn:
            total = conn.execute(f"SELECT COUNT(*) FROM ({_LIST_SQL}{clause})", params).fetchone()[0]
            rows = conn.execute(
                f"{_LIST_SQL}{clause} ORDER BY {SORTS[sort]} LIMIT ? OFFSET ?",
                [*params, page_size, (page - 1) * page_size],
            ).fetchall()
            held = _at_work(conn)
        return JobPage(
            items=[_summary(row, held) for row in rows], total=total, page=page, page_size=page_size
        )

    @api.get("/api/states")
    def states() -> StatesView:
        from jobbot.pipeline.board import LANES, ROUNDS

        return StatesView(
            words=state.WORDS,
            lists={name: [s for s in Status if s in members] for name, members in state.LISTS.items()},
            rounds={lane: LANES[lane] for lane in ROUNDS},
        )

    @api.get("/api/jobs/{application_id}")
    def job(application_id: int) -> JobDetail:
        with db() as conn:
            row = conn.execute(f"{_LIST_SQL} WHERE a.id = ?", (application_id,)).fetchone()
            if row is None:
                raise HTTPException(404, f"no application {application_id}")
            events = repo.events_for(conn, application_id)
            notes = repo.notes_for(conn, application_id)
            runs = repo.apply_runs_for(conn, application_id)[-5:]
            tries = [_try(conn, run, settings.data.traces) for run in reversed(runs)]
            held = _at_work(conn)
        cover = Path(row["cover_path"]).with_suffix(".txt") if row["cover_path"] else None
        cv = Path(row["cv_path"]).with_name("cv.txt") if row["cv_path"] else None
        return JobDetail(
            **_summary(row, held).model_dump(),
            description=row["description"],
            enriched=bool(row["enriched_at"]),
            master=row["master"] or "",
            has_cv=bool(row["cv_path"] and Path(row["cv_path"]).is_file()),
            has_cover=bool(row["cover_path"] and Path(row["cover_path"]).is_file()),
            cover_text=cover.read_text(encoding="utf-8") if cover and cover.is_file() else None,
            cv_text=to_markdown(cv.read_text(encoding="utf-8")) if cv and cv.is_file() else None,
            masters=sorted(p.stem for p in (config.folder / "masters").glob("*.md")),
            outcome=row["outcome"],
            undo=state.undo_target(state.latest_change(events)),
            can_edit=row["status"] in state.EDITABLE and not _filling(row, held),
            can_redraft=row["status"] in state.REDRAFTABLE and not _filling(row, held),
            events=events,
            notes=notes,
            tries=tries,
        )

    @api.get("/api/applications/{application_id}/tries/{run_id}/screenshot")
    def try_screenshot(application_id: int, run_id: int) -> FileResponse:
        with db() as conn:
            run = next((r for r in repo.apply_runs_for(conn, application_id) if r.id == run_id), None)
        path = _shot(run, settings.data.traces) if run else None
        if path is None:
            raise HTTPException(404, "no screenshot")
        return FileResponse(path, media_type="image/png")

    @api.put("/api/applications/{application_id}/cv")
    async def save_cv(application_id: int, body: CvSave) -> Moved:
        from jobbot.pipeline.draft import NotEditable, edit_cv

        try:
            text = from_markdown(body.text)
        except NotACv as error:
            raise HTTPException(422, str(error)) from error
        if not text:
            raise HTTPException(422, "the CV is empty")
        with db() as conn:
            try:
                await edit_cv(conn, application_id, text, paper=settings.paper)
            except KeyError as error:
                raise HTTPException(404, f"no application {application_id}") from error
            except NotEditable as error:
                raise HTTPException(409, str(error)) from error
            app = repo.get_application(conn, application_id)
        assert app is not None
        return Moved(application_id=application_id, status=app.status)

    @api.put("/api/applications/{application_id}/cover")
    async def save_cover(application_id: int, body: CoverSave) -> Moved:
        from jobbot.pipeline.cover import edit_cover
        from jobbot.pipeline.draft import NotEditable

        if not body.text.strip():
            raise HTTPException(422, "the cover letter is empty")
        with db() as conn:
            try:
                await edit_cover(conn, application_id, body.text, paper=settings.paper)
            except KeyError as error:
                raise HTTPException(404, f"no application {application_id}") from error
            except NotEditable as error:
                raise HTTPException(409, str(error)) from error
            app = repo.get_application(conn, application_id)
        assert app is not None
        return Moved(application_id=application_id, status=app.status)

    @api.post("/api/applications/{application_id}/redraft")
    def start_redraft(application_id: int, body: RedraftRequest) -> TaskState:
        from jobbot.facts.profile import load_material
        from jobbot.pipeline.draft import NotEditable, editable

        with db() as conn:
            try:
                editable(conn, application_id, redraft=True)
            except KeyError as error:
                raise HTTPException(404, f"no application {application_id}") from error
            except NotEditable as error:
                raise HTTPException(409, str(error)) from error
            row = conn.execute(f"{_LIST_SQL} WHERE a.id = ?", (application_id,)).fetchone()
        _ready(config, ["draft"])
        try:
            material = load_material()
        except ConfigError as error:
            raise HTTPException(422, str(error)) from error
        if body.master and body.master not in material.masters:
            raise HTTPException(422, f"no master CV called {body.master!r}")

        async def work(task: Task) -> None:
            from jobbot.llm.client import LLM
            from jobbot.pipeline.draft import redraft

            conn = connect(settings.data.db, migrate=False)
            try:
                tailored = await redraft(
                    conn,
                    LLM(settings, conn),
                    material,
                    settings.draft,
                    settings.data.output,
                    application_id,
                    body.master,
                    body.requests,
                    paper=settings.paper,
                )
            finally:
                conn.close()
            flags = tailored.risk_flags
            task.say(
                f"new CV ({tailored.status}), " + (f"{len(flags)} to check" if flags else "nothing flagged")
            )
            task.say("back in Matched" if row["status"] == "ready" else "still in Matched")

        return _start(tasks, "run", f"redraft {row['company']}", work)

    @api.post("/api/applications/{application_id}/notes")
    def add_note(application_id: int, body: NoteIn) -> Note:
        text = body.text.strip()
        if not text:
            raise HTTPException(422, "write the note first")
        with db() as conn:
            if repo.get_application(conn, application_id) is None:
                raise HTTPException(404, f"no application {application_id}")
            return repo.add_note(conn, application_id, text)

    @api.put("/api/applications/{application_id}/notes/{note_id}")
    def edit_note(application_id: int, note_id: int, body: NoteIn) -> Note:
        text = body.text.strip()
        if not text:
            raise HTTPException(422, "write the note first")
        with db() as conn:
            note = repo.edit_note(conn, application_id, note_id, text)
        if note is None:
            raise HTTPException(404, f"no note {note_id} on application {application_id}")
        return note

    @api.delete("/api/applications/{application_id}/notes/{note_id}", status_code=204)
    def delete_note(application_id: int, note_id: int) -> Response:
        with db() as conn:
            if not repo.delete_note(conn, application_id, note_id):
                raise HTTPException(404, f"no note {note_id} on application {application_id}")
        return Response(status_code=204)

    @api.put("/api/jobs/{application_id}/description")
    def save_description(application_id: int, body: DescriptionSave) -> Moved:
        """The description of a job jobbot could not read; scoring picks it up on the next run."""
        text = body.text.strip()
        if not text:
            raise HTTPException(422, "paste the job description")
        with db() as conn:
            app = repo.get_application(conn, application_id)
            if app is None:
                raise HTTPException(404, f"no application {application_id}")
            if not repo.set_description(conn, app.job_id, text):
                raise HTTPException(409, "this job already has a description")
        return Moved(application_id=application_id, status=app.status)

    def _document(application_id: int, which: Literal["cv_path", "cover_path"]) -> FileResponse:
        with db() as conn:
            app = repo.get_application(conn, application_id)
        path = getattr(app, which) if app else None
        if path is None or not Path(path).is_file():
            raise HTTPException(404, "no such document")
        return FileResponse(path, media_type="application/pdf")

    @api.get("/api/applications/{application_id}/cv")
    def cv(application_id: int) -> FileResponse:
        return _document(application_id, "cv_path")

    @api.get("/api/applications/{application_id}/cover")
    def cover(application_id: int) -> FileResponse:
        return _document(application_id, "cover_path")

    @api.get("/api/stats")
    def stats(days: Annotated[int | None, Query(ge=1)] = None) -> StatsView:
        from dataclasses import asdict

        from jobbot.pipeline.stats import stats as read_stats

        with db() as conn:
            result = read_stats(conn, days)
        return StatsView.model_validate(asdict(result))

    # ── The person's decisions ───────────────────────────────────────────────

    @api.post("/api/review")
    def review(body: ReviewDecision) -> list[Moved]:
        from jobbot.pipeline.runner import complete

        target = state.DECISIONS[body.decision][0]
        moved: list[Moved] = []
        with db() as conn:
            held = _at_work(conn)
            for app_id in body.application_ids:
                try:
                    repo.decide(conn, app_id, body.decision, going=held)
                    moved.append(Moved(application_id=app_id, status=target))
                except (InvalidTransition, KeyError) as error:
                    moved.append(Moved(application_id=app_id, error=str(error)))
        done = [m.application_id for m in moved if m.status]
        # What they need next is made now, or once the current run has ended: a cover letter for one to
        # apply to (as `jobbot review --ready` does), a CV for one that was not a match.
        if done and target == Status.READY and settings.writes_letters:
            tasks.follow(
                "cover letters",
                lambda: _stages_work(settings, [Stage.WRITE_COVER_LETTERS], config_dir=folder),
                lambda: _waits(Stage.WRITE_COVER_LETTERS),
            )
        if done and target == Status.SCORED:
            tasks.follow(
                f"CV for {_names(done)}",
                lambda: _stages_work(
                    settings, complete([Stage.TAILOR_CVS], settings), only=done, config_dir=folder
                ),
                lambda: _waits(Stage.TAILOR_CVS, done),
            )
        return moved

    def _waits(stage: Stage, only: list[int] | None = None) -> bool:
        with db() as conn:
            return bool(repo.pending(conn, stage, 1, only=only))

    def _names(ids: list[int]) -> str:
        if len(ids) > 1:
            return f"{len(ids)} applications"
        with db() as conn:
            app = repo.get_application(conn, ids[0])
            job = repo.get_job(conn, app.job_id) if app else None
        return job.company if job else str(ids[0])

    def _at_work(conn: sqlite3.Connection) -> bool:
        """Whether a run is going, here or from the terminal: it may have a form open."""
        return _running_id() is not None or repo.at_work(conn, dashboard=False)

    @api.post("/api/applications/{application_id}/restore")
    def restore(application_id: int) -> Moved:
        """Take back a skip: the application returns to where it was."""
        with db() as conn:
            app = repo.get_application(conn, application_id)
            if app is None:
                raise HTTPException(404, f"no application {application_id}")
            if app.status != Status.SKIPPED:
                raise HTTPException(409, f"it is {app.status}, not skipped")
            try:
                app = repo.undo(conn, application_id, note="skip undone")
            except ValueError as error:
                raise HTTPException(409, str(error)) from error
        return Moved(application_id=application_id, status=app.status)

    @api.post("/api/applications/{application_id}/outcome")
    def outcome(application_id: int, body: OutcomeChange) -> Moved:
        from jobbot.pipeline.track import record

        with db() as conn:
            try:
                status = record(conn, application_id, body.outcome, body.note, going=_at_work(conn))
            except (InvalidTransition, KeyError) as error:
                raise HTTPException(409, str(error)) from error
        return Moved(application_id=application_id, status=status)

    @api.post("/api/applications/{application_id}/sent")
    def sent(application_id: int) -> Moved:
        """The person found that a send without a confirmation did go (an email, the site's list)."""
        with db() as conn:
            try:
                said = "you confirmed it was sent"
                if not repo.confirm_sent(conn, application_id, said, actor=Actor.HUMAN):
                    raise HTTPException(409, "it is not a send waiting for its confirmation")
                status = repo.get_application(conn, application_id)
            except KeyError as error:
                raise HTTPException(404, f"no application {application_id}") from error
        return Moved(application_id=application_id, status=status.status if status else None)

    @api.post("/api/applications/{application_id}/undo")
    def undo(application_id: int) -> Moved:
        """Take back the news recorded last: sent by hand, or a stage."""
        with db() as conn:
            try:
                status = repo.undo(conn, application_id, note="undone by you").status
            except KeyError as error:
                raise HTTPException(404, f"no application {application_id}") from error
            except ValueError as error:
                raise HTTPException(409, str(error)) from error
        return Moved(application_id=application_id, status=status)

    @api.get("/api/board")
    def board() -> Board:
        from jobbot.pipeline.board import LANES, cards

        with db() as conn:
            by_lane = cards(conn)
        return Board(
            lanes=[
                BoardLane(id=lane, title=title, cards=[BoardCard.model_validate(c) for c in by_lane[lane]])
                for lane, title in LANES.items()
            ]
        )

    @api.post("/api/applications/{application_id}/lane")
    def move_lane(application_id: int, body: LaneMove) -> Moved:
        from jobbot.pipeline.board import move

        with db() as conn:
            try:
                status = move(conn, application_id, body.lane)
            except KeyError as error:
                raise HTTPException(404, f"no application {application_id}") from error
            except InvalidTransition as error:
                raise HTTPException(409, str(error)) from error
        return Moved(application_id=application_id, status=status)

    # ── Background runs ──────────────────────────────────────────────────────

    def _current() -> Task:
        if tasks.current is None:
            raise HTTPException(404, "nothing has run yet")
        return tasks.current

    @api.get("/api/task")
    def task() -> TaskState | None:
        return tasks.current.snapshot() if tasks.current else None

    @api.get("/api/runs")
    def runs(before: int | None = None, limit: Annotated[int, Query(ge=1, le=200)] = 50) -> list[RunSummary]:
        from jobbot.db.run_log import list_runs

        with db() as conn:
            rows = list_runs(conn, before=before, limit=limit, running=_running_id())
        return [RunSummary.model_validate(row) for row in rows]

    @api.get("/api/runs/{run_id}")
    def run_detail(run_id: int) -> RunDetail:
        from jobbot.db.run_log import get_run

        with db() as conn:
            row = get_run(conn, run_id, running=_running_id())
        if row is None:
            raise HTTPException(404, f"no run {run_id}")
        return RunDetail.model_validate(row)

    def _running_id() -> int | None:
        task = tasks.current
        return task.log.run_id if task and task.log and task.state.running else None

    @api.post("/api/runs")
    def start_run(body: RunRequest) -> TaskState:
        from jobbot.pipeline.runner import DASHBOARD_ORDER, UnknownStage, complete, resolve, run_label

        try:
            names = resolve(body.stages or None, DASHBOARD_ORDER)
        except UnknownStage as error:
            raise HTTPException(422, str(error)) from error
        ids = body.application_ids
        if ids is not None:
            whole_only = (Stage.FIND_JOBS, Stage.APPROVE_CVS, Stage.CHECK_REPLIES)
            if whole := [name for name in names if name in whole_only]:
                raise HTTPException(422, f"{', '.join(whole)} does not take chosen applications")
            with db() as conn:
                if not any(repo.pending(conn, Stage(name), only=ids) for name in names):
                    raise HTTPException(409, "it does not wait for this step, or its posting is closed")
        applying = names == [Stage.APPLY_TO_JOBS]
        # Forms alone: the letters stage comes along only when one is missing.
        letters = body.letters and (not applying or _waits(Stage.WRITE_COVER_LETTERS, ids))
        names = complete(names, settings, letters=letters)
        _ready(config, names)
        dry = body.dry_run and Stage.APPLY_TO_JOBS in names
        label = "apply" if applying else run_label(names)
        label += " (dry run)" if dry else ""
        work = _stages_work(
            settings,
            names,
            brief=True,
            only=ids,
            dry_run=body.dry_run,
            letters=body.letters,
            config_dir=folder,
        )
        return _start(tasks, "apply" if applying else "run", label, work)

    @api.post("/api/task/stop")
    def stop_task() -> TaskState:
        current = tasks.current
        if current is None or not current.stop():
            raise HTTPException(409, "nothing is running")
        return current.snapshot()

    # ── Adding a job ─────────────────────────────────────────────────────────

    @api.post("/api/jobs")
    def add_job(body: AddJob) -> Added:
        from jobbot.domain.ats import initial_ats
        from jobbot.sources.base import SourceError
        from jobbot.sources.common import Http
        from jobbot.sources.manual import NeedsDetails, fetch_url, from_details

        url, text = body.url.strip(), body.text.strip()
        if not (url or text):
            raise HTTPException(422, "give a link or paste the job description")
        details = {"title": body.title, "company": body.company, "location": body.location}

        async def read():  # noqa: ANN202
            if url and not text:
                async with Http() as http:
                    job = await fetch_url(http, url)
                if job:
                    return job
            return from_details(url=url or None, description=text, **details)

        try:
            raw = asyncio.run(read())
        except NeedsDetails as error:
            raise HTTPException(422, {"message": str(error), "errors": [], "needs_details": True}) from error
        except SourceError as error:
            raise HTTPException(502, str(error)) from error
        with db() as conn:
            job, created = repo.add_discovered(conn, raw, ats=initial_ats(raw))
            app = repo.application_for_job(conn, job.id)
            note = "" if created else repo.known_job_note(conn, job)
        application_id = app.id if app else None
        return Added(
            application_id=application_id, created=created, title=job.title, company=job.company, note=note
        )

    # ── Sign-ins ─────────────────────────────────────────────────────────────

    @api.get("/api/accounts")
    def accounts() -> list[Account]:
        from jobbot.browser.login import START_URLS, session_info
        from jobbot.browser.session import state_file

        return [
            Account(platform=p, **session_info(state_file(settings.data.profiles, p), p)) for p in START_URLS
        ]

    @api.post("/api/accounts/{platform}/login")
    def start_login(platform: str) -> TaskState:
        from jobbot.browser.login import START_URLS, login
        from jobbot.browser.session import state_file

        if platform not in START_URLS:
            raise HTTPException(404, f"no sign-in for {platform}")

        async def work(task: Task) -> None:
            async def confirmed() -> None:
                question = f"Sign in to {platform} in the browser window jobbot opened, then confirm here."
                await task.ask(Decision(id=0, kind="signin", question=question))

            settings.data.ensure()
            state = state_file(settings.data.profiles, platform)
            if not await login(platform, state, say=task.say, press_enter=confirmed):
                raise RuntimeError(f"not signed in to {platform}: try again")

        return _start(tasks, "login", f"sign in to {platform}", work)

    # ── Gmail tracking ───────────────────────────────────────────────────────

    def _mail_items(conn: sqlite3.Connection, states: tuple[str, ...], limit: int) -> list[MailItem]:
        from jobbot.mail import inbox

        return [MailItem.model_validate(row) for row in inbox.messages(conn, states, limit)]

    @api.get("/api/mail")
    def mail_view() -> MailView:
        from jobbot.mail import gmail

        profiles = settings.data.profiles
        token = gmail.read_token(profiles) or {}
        account = MailAccount(
            client=(profiles / gmail.CLIENT_FILE).is_file(),
            connected=bool(token.get("refresh_token")),
            email=token.get("email", ""),
        )
        with db() as conn:
            pending = _mail_items(conn, ("pending",), 100)
            recent = _mail_items(conn, ("changed", "matched"), 30)
        return MailView(account=account, pending=pending, recent=recent)

    @api.put("/api/mail/client")
    def mail_client(body: MailClient) -> MailView:
        from jobbot.mail import gmail

        try:
            gmail.save_client(settings.data.profiles, body.json_text)
        except gmail.GmailError as error:
            raise HTTPException(422, str(error)) from error
        return mail_view()

    @api.post("/api/mail/connect")
    def mail_connect() -> TaskState:
        from jobbot.mail import gmail

        try:
            client = gmail.load_client(settings.data.profiles)
        except gmail.GmailError as error:
            raise HTTPException(422, str(error)) from error

        async def work(task: Task) -> None:
            address = await gmail.authorize_here(client, settings.data.profiles, task.say)
            task.say(f"Gmail connected: {address} (read-only)")

        return _start(tasks, "login", "connect Gmail", work)

    @api.delete("/api/mail")
    async def mail_disconnect() -> MailView:
        import httpx

        from jobbot.mail import gmail

        async with httpx.AsyncClient(timeout=15) as http:
            await gmail.disconnect(settings.data.profiles, http)
        return mail_view()

    @api.post("/api/mail/sync")
    def mail_sync() -> TaskState:
        from jobbot.pipeline.runner import _read_mail

        async def work(task: Task) -> None:
            from jobbot.llm.client import LLM

            conn = connect(settings.data.db, migrate=False)
            progress.stage_start(Stage.CHECK_REPLIES)
            try:
                summary, errors, stopped = await _read_mail(conn, LLM(settings, conn), settings)
            finally:
                conn.close()
            failed = bool(errors) and not summary  # nothing read because of an error: the whole read failed
            progress.stage_end(
                Stage.CHECK_REPLIES,
                summary.rstrip("; ") or ("could not read Gmail" if failed else "Gmail is not connected"),
                errors=errors,
                stopped=stopped,
                failed=failed,
            )

        return _start(tasks, "mail", "read Gmail", work)

    def _mail_action(action: Callable[[sqlite3.Connection], object]) -> MailView:
        with db() as conn:
            try:
                action(conn)
            except KeyError as error:
                raise HTTPException(404, f"no such email or application: {error}") from error
            except (ValueError, InvalidTransition) as error:
                raise HTTPException(409, str(error)) from error
        return mail_view()

    @api.post("/api/mail/{mail_id}/confirm")
    def mail_confirm(mail_id: int, body: MailConfirm) -> MailView:
        from jobbot.mail import inbox

        return _mail_action(lambda conn: inbox.confirm(conn, mail_id, body.application_id, body.stage))

    @api.post("/api/mail/{mail_id}/dismiss")
    def mail_dismiss(mail_id: int) -> MailView:
        from jobbot.mail import inbox

        return _mail_action(lambda conn: inbox.dismiss(conn, mail_id))

    @api.post("/api/mail/{mail_id}/undo")
    def mail_undo(mail_id: int) -> MailView:
        from jobbot.mail import inbox

        return _mail_action(lambda conn: inbox.undo(conn, mail_id))

    # ── Schedule ─────────────────────────────────────────────────────────────

    @api.get("/api/schedule")
    def schedule_view() -> ScheduleView:
        return _schedule_view(settings)

    @api.put("/api/schedule")
    def schedule_install(body: ScheduleRequest) -> ScheduleView:
        from jobbot import schedule
        from jobbot.pipeline.runner import UnknownStage, resolve

        if sys.platform != "darwin":
            raise HTTPException(422, "scheduling from here needs macOS: run the command shown instead")
        try:
            names = resolve(body.stages) if body.stages else []
        except UnknownStage as error:
            raise HTTPException(422, str(error)) from error
        hour, minute = (int(part) for part in body.at.split(":"))
        try:
            schedule.install(schedule.job_for(names, hour, minute, settings.data.root))
        except RuntimeError as error:
            raise HTTPException(500, str(error)) from error
        return _schedule_view(settings)

    @api.delete("/api/schedule")
    def schedule_remove() -> ScheduleView:
        from jobbot import schedule

        schedule.remove()
        return _schedule_view(settings)

    @api.get("/api/setup")
    def setup() -> SetupView:
        from jobbot.server.setup import setup_view

        with db() as conn:
            return setup_view(settings, config, conn)

    # ── Settings ─────────────────────────────────────────────────────────────

    @api.get("/api/config")
    def config_view() -> ConfigView:
        return _config_view(config)

    @api.get("/api/config/file")
    def config_file(name: str) -> ConfigText:
        try:
            text = config.read(name)
        except KeyError as error:
            raise HTTPException(404, f"{name} is not a config file") from error
        try:
            config.check(name, text)
            problems = []
        except Invalid as error:
            problems = error.errors
        kind = "markdown" if name.endswith(".md") else "yaml"
        return ConfigText(name=name, kind=kind, text=text, problems=problems)

    @api.put("/api/config/file")
    def save_config_file(body: ConfigSave) -> ConfigSaved:
        try:
            config.write(body.name, body.text, confirmed=body.confirmed)
        except KeyError as error:
            raise HTTPException(404, f"{body.name} is not a config file") from error
        except Invalid as error:
            raise _invalid(error) from error
        except Sensitive as error:
            raise _to_confirm(error) from error
        return _saved(config, body.name)

    @api.delete("/api/config/file", status_code=204)
    def delete_master(name: str) -> None:
        try:
            config.delete_master(name)
        except KeyError as error:
            raise HTTPException(404, f"{name} is not a master CV") from error
        except InUse as error:
            raise HTTPException(409, str(error)) from error

    @api.post("/api/config/undo")
    def undo_config_save(body: ConfigUndo) -> ConfigSaved:
        try:
            config.undo(body.name, confirmed=body.confirmed)
        except InUse as error:
            raise HTTPException(409, str(error)) from error
        except Invalid as error:  # what it held before did not load either
            raise _invalid(error) from error
        except Sensitive as error:
            raise _to_confirm(error) from error
        return _saved(config, body.name)

    @api.patch("/api/config/values")
    def save_config_values(body: ValueSave) -> ConfigSaved:
        try:
            config.update_values(body.name, body.values, confirmed=body.confirmed)
        except KeyError as error:
            raise HTTPException(404, f"{body.name} has no form value {error.args[0]}") from error
        except Invalid as error:
            raise _invalid(error) from error
        except Sensitive as error:
            raise _to_confirm(error) from error
        return _saved(config, body.name)

    @api.get("/api/cv/preview")
    async def preview_cv(name: str) -> Response:
        """A master CV as a PDF, printed from its text as it is saved now. Nothing is kept."""
        from tempfile import TemporaryDirectory

        from jobbot.facts.readiness import load_facts
        from jobbot.facts.resume import contact_line
        from jobbot.render.pdf import build_master_html, render_pdf

        if not name.startswith("masters/"):
            raise HTTPException(404, f"{name} is not a master CV")
        try:
            text = config.read(name)
        except KeyError as error:
            raise HTTPException(404, f"{name} is not a master CV") from error
        if not text.strip():
            raise HTTPException(404, "this CV has no text yet")
        slug = Path(name).stem
        me = load_facts(config.folder).profile
        with TemporaryDirectory() as folder:
            html = build_master_html(text, slug, settings.paper, me.location, contact_line(me))
            pdf = (await render_pdf(html, Path(folder) / "cv.pdf")).read_bytes()
        headers = {"Content-Disposition": f'inline; filename="{slug}.pdf"', "Cache-Control": "no-store"}
        return Response(pdf, media_type="application/pdf", headers=headers)

    @api.post("/api/cv/import")
    async def import_cv(request: Request) -> CvImported:
        """Read a CV sent as the request's body (a PDF, or plain text). Writes no file and logs none of it."""
        from jobbot.facts.cv_import import MAX_BYTES, contact_values, free_name, read_cv
        from jobbot.llm.client import LLM
        from jobbot.llm.provider import PdfUnsupported, ProviderError, UsageLimitError
        from jobbot.llm.quota import QuotaExceeded

        kind = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if kind not in ("application/pdf", "text/plain"):
            raise HTTPException(415, "Only a PDF can be uploaded. Save it as a PDF, or paste its text.")
        body = bytearray()
        async for chunk in request.stream():
            body += chunk
            if len(body) > MAX_BYTES:
                raise HTTPException(413, "This file is over 10 MB. Save a smaller PDF, or paste its text.")
        pdf = bytes(body) if kind == "application/pdf" else None
        text = ""
        if pdf is not None:
            if b"%PDF-" not in pdf[:1024]:
                raise HTTPException(422, "This is not a PDF file. Save your CV as a PDF, or paste its text.")
        else:
            try:
                text = body.decode("utf-8").strip()
            except UnicodeDecodeError as error:
                raise HTTPException(422, "This text could not be read.") from error
            if not text:
                raise HTTPException(422, "Paste the text of your CV first.")

        conn = connect(settings.data.db, migrate=False)
        try:
            found = await read_cv(LLM(settings, conn), pdf=pdf, text=text)
        except PdfUnsupported as error:
            raise HTTPException(422, str(error)) from error
        except (UsageLimitError, QuotaExceeded) as error:
            raise HTTPException(429, str(error)) from error
        except ProviderError as error:
            detail = f"Your CV could not be read: {str(error)[:200]}. Try again, or paste its text."
            raise HTTPException(502, detail) from error
        finally:
            conn.close()
        taken = {
            f.name.removeprefix("masters/").removesuffix(".md")
            for f in config.files()
            if f.name.startswith("masters/")
        }
        return CvImported(
            name=free_name(found.role, taken), contact=contact_values(found.contact), markdown=found.markdown
        )

    @contextmanager
    def _from_cvs() -> Iterator[tuple[LLM, Facts]]:
        """The model and what to write from; a call that fails is told to the person."""
        from jobbot.facts.readiness import load_facts
        from jobbot.llm.client import LLM
        from jobbot.llm.provider import ProviderError, UsageLimitError
        from jobbot.llm.quota import QuotaExceeded

        facts = load_facts(config.folder)
        if not facts.masters:
            raise HTTPException(422, "Add your CV in Settings first: this is written from it.")
        conn = connect(settings.data.db, migrate=False)
        try:
            yield LLM(settings, conn), facts
        except (UsageLimitError, QuotaExceeded) as error:
            raise HTTPException(429, str(error)) from error
        except ProviderError as error:
            raise HTTPException(502, f"It could not be written: {str(error)[:200]}. Try again.") from error
        finally:
            conn.close()

    @api.post("/api/config/draft")
    async def draft_config_text(body: DraftRequest) -> TextDraft:
        """Draft a text from the person's CVs and searches. Writes no file and logs none of it."""
        from jobbot.facts.drafts import draft_text

        with _from_cvs() as (llm, facts):
            return TextDraft(text=await draft_text(llm, body.name, facts, config.read(body.name)))

    @api.post("/api/searches/suggest")
    async def suggest() -> list[SearchSuggestion]:
        """Job titles to search for, from the person's CVs. Writes no file and logs none of it."""
        from jobbot.facts.drafts import suggest_searches

        with _from_cvs() as (llm, facts):
            found = await suggest_searches(llm, facts)
        return [SearchSuggestion(title=item.title, cv=item.cv) for item in found]

    @api.post("/api/decisions/{decision_id}")
    def decide(decision_id: int, body: DecisionAnswer) -> TaskState:
        current = _current()
        if not current.answer(decision_id, body.answer):
            raise HTTPException(404, f"decision {decision_id} is not waiting")
        return current.snapshot()

    @api.get("/api/decisions/{decision_id}/screenshot")
    def screenshot(decision_id: int) -> FileResponse:
        path = _current().screenshot(decision_id)
        if path is None or not path.is_file():
            raise HTTPException(404, "no screenshot")
        return FileResponse(path, media_type="image/png")

    # Registered last: the /api routes above must match before this catch-all.
    if static is not None:
        api.mount("/", StaticFiles(directory=static, html=True), name="webapp")
    return api


def _shot(run: ApplyRun, traces: Path) -> Path | None:
    """The run's screenshot, if it is still on disk and inside the traces folder."""
    if run.screenshot is None:
        return None
    path = Path(run.screenshot).resolve()
    return path if path.is_file() and path.is_relative_to(traces.resolve()) else None


def _try(conn: sqlite3.Connection, run: ApplyRun, traces: Path) -> ApplyTry:
    assert run.id is not None
    return ApplyTry(
        id=run.id,
        created_at=run.created_at,
        applier=run.applier,
        result=run.result,
        notes=run.reason,
        steps=run.steps,
        has_screenshot=_shot(run, traces) is not None,
        answers=[
            GivenAnswer(question=q, answer=a, source=s) for q, a, s in repo.answers_for_run(conn, run.id)
        ],
    )


def _schedule_view(settings: Settings) -> ScheduleView:
    from jobbot import schedule
    from jobbot.pipeline.runner import DEFAULT_STAGES

    job = schedule.job_for([], 8, 0, settings.data.root)
    mac = sys.platform == "darwin"
    found = schedule.installed() if mac else None
    return ScheduleView(
        supported=mac,
        installed=found is not None,
        at=f"{found.hour:02d}:{found.minute:02d}" if found else None,
        stages=found.stages if found else [],
        state=found.state if found else "",
        last_exit=found.last_exit if found else "",
        logs=str(job.logs),
        guarded=[str(p) for p in schedule.guarded(job)],
        python=str(job.python),
        by_hand=None if mac else schedule.by_hand(job)[1],
        by_hand_how=None if mac else schedule.by_hand(job)[0],
        default_stages=list(DEFAULT_STAGES),
    )


def _config_view(config: ConfigDir) -> ConfigView:
    def values(name: str) -> dict | None:
        try:
            return config.check(name, config.read(name)).model_dump(mode="json")
        except Invalid:
            return None

    review = config.review()
    return ConfigView(
        files=[ConfigFileInfo(name=f.name, kind=f.kind, exists=f.exists) for f in config.files()],
        settings=values("settings.yaml"),
        employers=values("employers.yaml"),
        profile=values("profile.yaml"),
        answers=values("answers.yaml"),
        indeed_available=_indeed_available(config.folder),
        problems=[*review.errors, *review.warnings, *review.searches],
        help=explanations(),
    )


def _indeed_available(folder: Path) -> bool | None:
    """Whether Indeed has a site in the country searched, or None before a country is set."""
    from jobbot.sources.jobspy import indeed_country

    try:
        country = load_settings(folder).search.country.strip()
    except ConfigError:
        return None
    return indeed_country(country) is not None if country else None


def _saved(config: ConfigDir, name: str) -> ConfigSaved:
    """After a save, what the person should know: masters that now disagree with the profile."""
    from jobbot.facts.profile import load_material, master_warnings

    warnings: list[str] = []
    if name == "profile.yaml" or name.startswith("masters/"):
        try:
            warnings = master_warnings(load_material(config.folder))
        except (ConfigError, ValueError) as error:
            warnings = [str(error)]
    return ConfigSaved(name=name, warnings=warnings)


def _ready(config: ConfigDir, stages: list[str]) -> None:
    """Refuse to start stages on config that would make them fail half way, or before the facts they need
    are filled in."""
    from jobbot.facts.readiness import blockers

    found = blockers(stages, config.folder)
    if found:
        detail = {
            "message": found.message(),
            "errors": [{"loc": "", "message": line, "line": None} for line in found.lines()],
        }
        raise HTTPException(422, detail)


def _invalid(error: Invalid) -> HTTPException:
    return HTTPException(422, {"message": str(error), "errors": [e.model_dump() for e in error.errors]})


def _to_confirm(error: Sensitive) -> HTTPException:
    ask = {"title": error.title, "text": error.text, "action": error.action}
    return HTTPException(409, {"message": error.title, "errors": [], "confirm": ask})


def _start(tasks: Tasks, kind: str, label: str, work) -> TaskState:  # noqa: ANN001
    try:
        return tasks.start(kind, label, work).snapshot()
    except Busy as error:
        raise HTTPException(409, str(error)) from error


def _stages_work(  # noqa: ANN202
    settings: Settings,
    names: list[str],
    *,
    brief: bool = False,
    only: list[int] | None = None,
    dry_run: bool = True,
    letters: bool = True,
    config_dir: Path | None = None,
):
    async def work(task: Task) -> None:
        from jobbot.facts.readiness import blockers
        from jobbot.pipeline.runner import brief_after, build_stages, run

        # The stages a review starts (the letter, the CV) come here without the checks of _ready.
        found = blockers(names, config_dir)
        if found:
            for line in found.lines():
                task.say(line, "error")
            task.say(f"not started: {found.message()}", "error")
            return
        settings.data.ensure()
        conn = connect(settings.data.db, migrate=False)
        try:
            stages = build_stages(settings, conn, only)
            stages[Stage.APPLY_TO_JOBS] = _apply_stage(settings, conn, task, only, dry_run, letters)
            report = await run(names, stages)
            if brief:
                summary, problems = brief_after(conn, settings, report)
                for problem in problems:
                    task.say(problem, "warn")
                if task.log is not None:
                    alone = (
                        set(names) <= {Stage.WRITE_COVER_LETTERS, Stage.APPLY_TO_JOBS}
                        and names[-1] == Stage.APPLY_TO_JOBS
                    )
                    task.log.summary = report.stages[-1].summary if alone else summary
            elif report.stopped:
                task.say(f"stopped early: {report.stopped}", "warn")
        finally:
            conn.close()

    return work


def _apply_stage(  # noqa: ANN202
    settings: Settings,
    conn: sqlite3.Connection,
    task: Task,
    only: list[int] | None,
    dry_run: bool,
    letters: bool,
):
    """The apply stage of a dashboard run: every send, and every question only the person can answer,
    waits for them in the dashboard."""
    from jobbot.pipeline.runner import StageResult

    async def approve(filled: Filled) -> bool:
        if dry_run:  # nothing is sent in a dry run: no need to ask
            return False
        decision = Decision(
            id=0, kind="send", summary=filled.summary, fields=filled.fields, sources=filled.sources
        )
        return await task.ask(decision, filled.screenshot) == "send"

    async def manual(question: str) -> Literal["continue", "later", "skip"]:
        answer = await task.ask(Decision(id=0, kind="manual", question=question))
        return answer if answer in ("continue", "skip") else "later"  # type: ignore[return-value]

    async def stage() -> StageResult:
        from jobbot.apply.session import apply_ready
        from jobbot.facts.profile import load_material

        got = await apply_ready(
            settings,
            conn,
            load_material(),
            approve=approve,
            manual=manual,
            dry_run=dry_run,
            limit=settings.submit.max_per_run if only is None else None,
            only=only,
            need_letter=letters and settings.writes_letters,
            warn=lambda text: progress.item(Stage.APPLY_TO_JOBS, "warn", text),
            hold=task.hold,
        )
        return StageResult(
            Stage.APPLY_TO_JOBS, got.summary(dry_run), stopped=got.stopped, data=got, details=got.lines
        )

    return stage


def _json(text: str | None) -> list[str]:
    import json

    return json.loads(text) if text else []


def _summary(row: sqlite3.Row, held: bool) -> JobSummary:
    status = Status(row["status"])
    moves = state.moves(
        status, has_cv=bool(row["cv_path"]), confirmed=bool(row["confirmed"]), filling=_filling(row, held)
    )
    return JobSummary(
        application_id=row["application_id"],
        job_id=row["id"],
        company=row["company"],
        title=row["title"],
        location=row["location"] or "",
        platform=row["platform"],
        ats=row["ats"],
        status=row["status"],
        score=row["score"],
        ghost_risk=row["ghost_risk"],
        risk_flags=_json(row["risk_flags_json"]),
        url=row["url"],
        apply_url=row["apply_url"],
        closed=row["closed_at"] is not None,
        discovered_at=row["discovered_at"],
        updated_at=row["updated_at"],
        waiting_for=repo.waiting_for(row),
        last_note=row["last_note"],
        salary=row["salary"],
        posted_at=row["posted_at"],
        reasons=_json(row["reasons_json"]),
        submitted_at=row["submitted_at"],
        round=row["round"],
        confirmed=bool(row["confirmed"]),
        filling=_filling(row, held),
        stuck=row["stuck"] if row["status"] == Status.READY else None,
        moves=moves,
        decisions=state.decisions(status, moves),
    )


def _filling(row: sqlite3.Row, going: bool) -> bool:
    since = row["filling_since"]
    return repo.filling(datetime.fromisoformat(since) if since else None, going)


def port_free(host: str, port: int) -> bool:
    """Whether the dashboard can listen there (bound as uvicorn binds, then let go)."""
    import socket

    with socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET) as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind((host, port))
        except OSError:
            return False
    return True


def serve(settings: Settings, *, open_browser: bool = True) -> None:
    import threading
    import webbrowser

    import uvicorn

    static = default_static()
    if static is None:
        raise ConfigError("The dashboard is not built: run `cd webapp && npm install && npm run build`.")
    url = f"http://{HOST}:{settings.server.port}"
    if not port_free(HOST, settings.server.port):
        raise ConfigError(
            f"Port {settings.server.port} is in use: jobbot may be running already, at {url}. "
            "Open that, stop the other one, or set server.port in config/settings.yaml."
        )
    if open_browser:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    print(f"jobbot dashboard at {url} (Ctrl-C to stop)", flush=True)  # noqa: T201  shows at once, even piped
    uvicorn.run(
        create_app(settings, static),
        host=HOST,
        port=settings.server.port,
        log_level="warning",
    )
