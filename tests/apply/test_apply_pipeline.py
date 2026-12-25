from __future__ import annotations

import asyncio
import email
import sqlite3
from pathlib import Path

import pytest

from jobbot.apply.answers import AnswerBook, Answerer, AnswerRule, from_profile, pick_option
from jobbot.apply.base import ApplyContext, ApplyOutcome, Blocked, Filled, OutcomeKind
from jobbot.apply.easy_apply import EasyApplyRun, Given
from jobbot.apply.email import EmailApplier, address
from jobbot.apply.router import Route, route
from jobbot.db import repo
from jobbot.domain.ats import initial_ats
from jobbot.domain.models import (
    Actor,
    Ats,
    BlockReason,
    CandidateProfile,
    Evaluation,
    GhostRisk,
    Platform,
    RawJob,
    Status,
)
from jobbot.domain.state import InvalidTransition
from jobbot.llm.provider import UsageLimitError
from jobbot.pipeline import progress
from jobbot.pipeline.apply import apply, auto_approves, fill
from jobbot.server.tasks import Task
from jobbot.settings import SubmitSettings
from jobbot.sources.liveness import Liveness

PROFILE = CandidateProfile.model_validate(
    {
        "first_name": "Alex",
        "last_name": "Example",
        "email": "alex@example.com",
        "phone_country_code": "+61",
        "phone": "400 111 222",
        "work_rights": "permanent resident",
        "needs_sponsorship": "no",
        "notice_period": "2 weeks",
    }
)
PROFILE.city, PROFILE.region = "Sydney", "NSW"


# ── answers ──────────────────────────────────────────────────────────────────


async def test_answers_come_from_config_then_profile_then_the_person() -> None:
    book = AnswerBook(rules=[AnswerRule(match=["salary expectation"], answer="140000")])
    answerer = Answerer(PROFILE, book)
    salary = await answerer.answer("What is your salary expectation?", "number", [])
    assert (salary.value, salary.source) == ("140000", "config")
    assert (await answerer.answer("Do you require visa sponsorship?", "radio", ["Yes", "No"])).value == "No"
    assert (await answerer.answer("Are you based in Sydney?", "select", ["Yes", "No"])).value == "Yes"
    assert (
        await answerer.answer("Notice period", "select", ["Immediately", "2 weeks", "1 month"])
    ).value == "2 weeks"
    assert (
        await answerer.answer("Expected salary", "text", [])
    ).source == "human"  # sensitive, not configured
    assert (await answerer.answer("Years of Kotlin?", "text", [])).value is None
    assert (
        await answerer.answer("Why do you want this job?", "textarea", [])
    ).value is None  # no model given


def test_profile_rules_and_option_matching() -> None:
    assert from_profile("Mobile phone number", "text", [], PROFILE).value == "400111222"  # type: ignore[union-attr]
    assert from_profile("Email address", "text", [], PROFILE).value == "alex@example.com"  # type: ignore[union-attr]
    assert pick_option(["Yes, I have", "No"], "yes") == "Yes, I have"


async def test_cover_letter_box_uses_the_finished_letter_only() -> None:
    finished = Answerer(PROFILE, AnswerBook(), cover_letter="Dear team,\n\nI built billing.")
    assert (await finished.answer("Cover letter", "textarea", [])).source == "cover"
    todo = Answerer(PROFILE, AnswerBook(), cover_letter="Dear team, [TODO: team]")
    assert (await todo.answer("Cover letter", "textarea", [])).value is None


# ── router ───────────────────────────────────────────────────────────────────


def job(conn: sqlite3.Connection, platform: Platform = Platform.LINKEDIN, **fields: object) -> int:
    raw = RawJob.model_validate(
        {
            "source": platform.value,
            "source_id": str(fields.get("source_id", "1")),
            "platform": platform,
            "url": f"https://{platform}.example/job/1",
            "title": "Backend Engineer",
            "company": str(fields.pop("company", "Acme")),
            "description": "Payments.",
        }
        | fields
    )
    stored, _ = repo.add_discovered(conn, raw, ats=initial_ats(raw))
    return stored.id


def test_routes(conn: sqlite3.Connection) -> None:
    by_hand = ["hardsite.com"]
    linkedin = repo.get_job(conn, job(conn))
    greenhouse = repo.get_job(
        conn,
        job(
            conn,
            Platform.INDEED,
            source_id="2",
            company="B",
            apply_url="https://boards.greenhouse.io/b/jobs/1",
        ),
    )
    mail = repo.get_job(
        conn, job(conn, Platform.MANUAL, source_id="3", company="C", apply_url="mailto:jobs@c.com?s=x")
    )
    hard = repo.get_job(
        conn,
        job(conn, Platform.INDEED, source_id="4", company="D", apply_url="https://careers.hardsite.com/1"),
    )
    assert linkedin and greenhouse and mail and hard
    assert [route(j, by_hand) for j in (linkedin, greenhouse, mail, hard)] == [
        Route.EASY_APPLY,
        Route.AGENT,
        Route.EMAIL,
        Route.MANUAL,
    ]
    assert address(mail) == "jobs@c.com"


# ── pipeline ─────────────────────────────────────────────────────────────────


def ready(
    conn: sqlite3.Connection, tmp_path: Path, job_id: int, score: int = 80, flags: list[str] | None = None
) -> int:
    app = repo.application_for_job(conn, job_id)
    assert app is not None
    folder = tmp_path / str(job_id)
    folder.mkdir()
    (folder / "cv.pdf").write_bytes(b"%PDF")
    repo.add_evaluation(
        conn,
        Evaluation(job_id=job_id, score=score, ghost_risk=GhostRisk.LOW, provider="fake", prompt_version="1"),
    )
    for status in (Status.SCORED, Status.DRAFTED):
        repo.transition(conn, app.id, status, actor=Actor.SYSTEM)
    repo.update_application(conn, app.id, cv_path=folder / "cv.pdf", risk_flags=flags or [])
    repo.transition(conn, app.id, Status.READY, actor=Actor.HUMAN)
    return app.id


class FakeApplier:
    name = "fake"

    def __init__(self, outcome: ApplyOutcome, *, ask: bool = False) -> None:
        self.outcome = outcome
        self.ask = ask
        self.contexts: list[ApplyContext] = []
        self.approved: list[bool] = []
        self.run = EasyApplyRun()

    def can_handle(self, job: object) -> bool:
        return True

    async def apply(self, ctx: ApplyContext, approve: object) -> ApplyOutcome:
        self.contexts.append(ctx)
        if self.ask and not ctx.dry_run:
            self.approved.append(await approve(Filled(submit_selector="#send")))  # type: ignore[operator]
        return self.outcome


async def open_(url: str) -> Liveness:
    return Liveness.OPEN


async def no(filled: Filled) -> bool:
    return False


def status(conn: sqlite3.Connection, app_id: int) -> Status:
    app = repo.get_application(conn, app_id)
    assert app is not None
    return app.status


async def test_dry_run_fills_and_keeps_the_application_ready(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = ready(conn, tmp_path, job(conn))
    notes = "Acme — Engineer: assumed AUD for salary"
    filled = Filled(submit_selector="#send", summary=notes, steps=3)
    shot, traces = tmp_path / "traces" / "filled.png", tmp_path / "traces"
    outcome = ApplyOutcome(kind=OutcomeKind.DRY_RUN, filled=filled, screenshot=shot, trace_dir=traces)
    fake = FakeApplier(outcome)
    fake.run = EasyApplyRun(
        answers=[Given("Email", "a@b.c", "config"), Given("Heard of us", "LinkedIn", "agent")]
    )
    report = await apply(conn, lambda *_: fake, no, check=open_, submit=SubmitSettings())
    assert report.filled == 1 and fake.contexts[0].dry_run
    assert status(conn, app_id) == Status.READY
    assert repo.events_for(conn, app_id)[-1].to_status == Status.READY  # a try is not a status change
    app = repo.get_application(conn, app_id)
    assert app is not None and app.filling_since is None  # and the form is let go
    runs = repo.apply_runs_for(conn, app_id)
    assert (runs[0].result, runs[0].steps, runs[0].reason) == ("dry_run", 3, notes)
    assert (runs[0].screenshot, runs[0].trace_dir) == (shot, traces)
    assert runs[0].id is not None
    assert repo.answers_for_run(conn, runs[0].id) == [
        ("Email", "a@b.c", "config"),
        ("Heard of us", "LinkedIn", "agent"),
    ]


async def test_one_without_its_letter_is_kept_and_does_not_take_a_place(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    bare, lettered = (
        ready(
            conn,
            tmp_path,
            job(conn, Platform.COMPANY_SITE, source_id=n, company=f"Co {n}", url=f"https://co.example/{n}"),
        )
        for n in ("1", "2")
    )
    letter = tmp_path / "cover.pdf"
    letter.with_suffix(".txt").write_text("Dear team, done")
    repo.update_application(conn, lettered, cover_path=letter)
    fake = FakeApplier(ApplyOutcome(kind=OutcomeKind.DRY_RUN))
    options = {"check": open_, "submit": SubmitSettings(), "limit": 1}
    report = await apply(conn, lambda *_: fake, no, need_letter=True, **options)  # type: ignore[arg-type]
    assert [ctx.application.id for ctx in fake.contexts] == [lettered]
    assert report.lines[0] == "1 kept ready: no cover letter could be written yet"
    assert status(conn, bare) == Status.READY
    await apply(conn, lambda *_: fake, no, only=[bare], **options)  # type: ignore[arg-type]
    assert fake.contexts[-1].application.id == bare  # asked for as it is


async def test_a_letter_with_a_gap_is_left_out_and_one_application_can_be_picked(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    ids = [
        ready(
            conn,
            tmp_path,
            job(
                conn, Platform.COMPANY_SITE, source_id=n, company=f"Acme {n}", url=f"https://acme.example/{n}"
            ),
        )
        for n in ("1", "2")
    ]
    for app_id, text in zip(ids, ("Dear Acme, [TODO: why]", "Dear Acme, done"), strict=True):
        app = repo.get_application(conn, app_id)
        assert app is not None and app.cv_path is not None
        app.cv_path.with_name("cover.txt").write_text(text)
        repo.update_application(conn, app_id, cover_path=app.cv_path.with_name("cover.pdf"))
    covers = []
    for app_id in ids:
        fake = FakeApplier(ApplyOutcome(kind=OutcomeKind.DRY_RUN))
        await apply(conn, lambda *_, f=fake: f, no, check=open_, submit=SubmitSettings(), only=[app_id])
        [ctx] = fake.contexts
        assert ctx.application.id == app_id
        covers.append(ctx.cover_path and ctx.cover_path.name)
    assert covers == [None, "cover.pdf"]


async def test_closed_postings_are_skipped_before_any_form(conn: sqlite3.Connection, tmp_path: Path) -> None:
    job_id = job(conn)
    app_id = ready(conn, tmp_path, job_id)

    async def closed(url: str) -> Liveness:
        return Liveness.CLOSED

    def never(*_: object) -> FakeApplier:
        raise AssertionError("no applier for a closed posting")

    report = await apply(conn, never, no, check=closed, submit=SubmitSettings())
    assert report.closed == 1 and status(conn, app_id) == Status.SKIPPED
    stored = repo.get_job(conn, job_id)
    assert stored is not None and stored.closed_at is not None


async def test_forms_without_an_applier_go_to_the_person(conn: sqlite3.Connection, tmp_path: Path) -> None:
    app_id = ready(conn, tmp_path, job(conn, Platform.INDEED, apply_url="https://jobs.lever.co/acme/1"))
    report = await apply(conn, lambda *_: None, no, check=open_, submit=SubmitSettings())
    assert report.stuck == 1 and status(conn, app_id) == Status.READY
    assert "no applier" in report.lines[0]
    last = repo.last_try(conn, app_id)
    assert last is not None and last.result == "blocked" and "no applier" in last.reason
    # It is not tried again by itself, only when the person asks for it.
    assert repo.pending(conn, repo.Stage.APPLY_TO_JOBS) == []
    assert [a.id for a in repo.pending(conn, repo.Stage.APPLY_TO_JOBS, only=[app_id])] == [app_id]


async def test_a_job_with_no_link_goes_to_the_person(conn: sqlite3.Connection, tmp_path: Path) -> None:
    app_id = ready(conn, tmp_path, job(conn, Platform.MANUAL, url=""))
    checked: list[str] = []

    async def check(url: str) -> Liveness:
        checked.append(url)
        return Liveness.OPEN

    fails = FakeApplier(ApplyOutcome(kind=OutcomeKind.FAILED))
    report = await apply(conn, lambda *_: fails, no, check=check, submit=SubmitSettings())
    assert report.stuck == 1 and report.failed == 0 and status(conn, app_id) == Status.READY
    assert "no link to apply to" in report.lines[0] and checked == []  # nothing to open


async def test_linkedin_jobs_wait_for_a_session(conn: sqlite3.Connection, tmp_path: Path) -> None:
    app_id = ready(conn, tmp_path, job(conn))
    report = await apply(conn, lambda *_: None, no, check=open_, submit=SubmitSettings())
    assert status(conn, app_id) == Status.READY and "jobbot login linkedin" in report.lines[0]


async def test_quota_keeps_the_application_ready_and_stops(conn: sqlite3.Connection, tmp_path: Path) -> None:
    from jobbot.llm.quota import QuotaExceeded

    first = ready(conn, tmp_path, job(conn, Platform.INDEED, apply_url="https://jobs.lever.co/acme/1"))
    second = ready(
        conn,
        tmp_path,
        job(conn, Platform.INDEED, source_id="2", company="B", apply_url="https://jobs.lever.co/b/1"),
    )
    tried: list[int] = []

    class Spent(FakeApplier):
        async def apply(self, ctx: ApplyContext, approve: object) -> ApplyOutcome:
            tried.append(ctx.application.id)
            raise QuotaExceeded("apply: 15/15 calls today")

    report = await apply(
        conn,
        lambda *_: Spent(ApplyOutcome(kind=OutcomeKind.FAILED)),
        no,
        check=open_,
        submit=SubmitSettings(),
    )
    assert tried == [first] and "15/15" in report.stopped
    assert status(conn, first) == Status.READY and status(conn, second) == Status.READY


async def test_live_send_asks_the_person_unless_the_auto_rule_approves(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    asked = ready(conn, tmp_path, job(conn), score=90)
    auto = ready(conn, tmp_path, job(conn, source_id="2", company="Beta"), score=96)
    fakes: dict[int, FakeApplier] = {}
    questions: list[Filled] = []

    def appliers(route: Route, job: object, app: object) -> FakeApplier:
        fake = FakeApplier(ApplyOutcome(kind=OutcomeKind.SUBMITTED, evidence="confirmed"), ask=True)
        fakes[app.id] = fake  # type: ignore[attr-defined]
        return fake

    async def person(filled: Filled) -> bool:
        questions.append(filled)
        return False

    rules = SubmitSettings(auto_submit=True, auto_min_score=95)
    await apply(conn, appliers, person, check=open_, submit=rules, dry_run=False)
    assert fakes[asked].approved == [False] and fakes[auto].approved == [True]
    assert len(questions) == 1  # only the job under the auto threshold was put to the person
    assert not auto_approves(SubmitSettings(auto_submit=True, auto_min_score=85), 90, ["judge: stretch"])
    assert not auto_approves(SubmitSettings(auto_submit=False), 99, [])


async def yes(filled: Filled) -> bool:
    return True


async def test_only_a_send_or_a_skip_changes_the_status(conn: sqlite3.Connection, tmp_path: Path) -> None:
    captcha = ApplyOutcome(kind=OutcomeKind.BLOCKED, blocked=Blocked(reason=BlockReason.CAPTCHA))
    missing = ApplyOutcome(kind=OutcomeKind.BLOCKED, blocked=Blocked(reason=BlockReason.MISSING_INFO))
    not_sent = ApplyOutcome(
        kind=OutcomeKind.BLOCKED,
        blocked=Blocked(reason=BlockReason.BROKEN_PAGE, detail="the send control did not respond"),
    )
    # (outcome, approved before it, status, confirmed, last try)
    cases = [
        (
            ApplyOutcome(kind=OutcomeKind.SUBMITTED, evidence="confirmed"),
            True,
            Status.SUBMITTED,
            True,
            "submitted",
        ),
        (ApplyOutcome(kind=OutcomeKind.UNCONFIRMED), True, Status.SUBMITTED, False, "unconfirmed"),
        (not_sent, True, Status.READY, True, "blocked"),  # the page showed nothing went
        (ApplyOutcome(kind=OutcomeKind.SKIPPED), False, Status.SKIPPED, True, "skipped"),
        (captcha, False, Status.READY, True, "blocked"),
        (missing, False, Status.READY, True, "blocked"),
        (ApplyOutcome(kind=OutcomeKind.FAILED, evidence="crash"), False, Status.READY, True, "failed"),
    ]
    for index, (outcome, approved, expected, confirmed, result) in enumerate(cases):
        app_id = ready(conn, tmp_path, job(conn, source_id=str(index), company=f"C{index}"))
        fake = FakeApplier(outcome, ask=approved)
        await apply(
            conn,
            lambda *_, fake=fake: fake,
            yes,
            check=open_,
            submit=SubmitSettings(),
            dry_run=False,
            only=[app_id],
        )
        app = repo.get_application(conn, app_id)
        assert app is not None and app.status == expected, outcome.kind
        assert app.confirmed == confirmed and app.filling_since is None, outcome.kind
        last = repo.last_try(conn, app_id)
        assert last is not None and last.result == result
    # A send is recorded once, when Send is pressed; its confirmation is history, not a status.
    sent = repo.events_for(conn, 1)
    assert [e.to_status for e in sent if e.from_status != e.to_status][-1] == Status.SUBMITTED
    assert sent[-1].from_status == sent[-1].to_status == Status.SUBMITTED and sent[-1].note == "confirmed"
    back = [e for e in repo.events_for(conn, 3) if e.from_status != e.to_status][-2:]
    assert [e.to_status for e in back] == [Status.SUBMITTED, Status.READY]
    assert back[-1].note.startswith("nothing was sent")
    # A failed try is taken again by the next run; a form jobbot could not fill waits for the person.
    assert [a.id for a in repo.pending(conn, repo.Stage.APPLY_TO_JOBS)] == [7]


async def test_linkedin_external_link_is_kept_for_the_next_route(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    job_id = job(conn)
    ready(conn, tmp_path, job_id)
    fake = FakeApplier(ApplyOutcome(kind=OutcomeKind.BLOCKED, blocked=Blocked(reason=BlockReason.OTHER)))
    fake.run = type("Run", (), {"answers": [], "external_url": "https://jobs.lever.co/acme/9"})()  # type: ignore[attr-defined]
    await apply(conn, lambda *_: fake, no, check=open_, submit=SubmitSettings())
    stored = repo.get_job(conn, job_id)
    assert (
        stored is not None and stored.apply_url == "https://jobs.lever.co/acme/9" and stored.ats == Ats.LEVER
    )


async def test_email_jobs_get_a_draft_with_attachments(conn: sqlite3.Connection, tmp_path: Path) -> None:
    app_id = ready(conn, tmp_path, job(conn, Platform.MANUAL, apply_url="mailto:jobs@acme.com"))
    app = repo.get_application(conn, app_id)
    assert app is not None and app.cv_path is not None
    (app.cv_path.parent / "cover.txt").write_text(
        "Dear Acme,\n\nI built billing.\n\nKind regards,\nAlex Example"
    )
    (app.cv_path.parent / "cover.pdf").write_bytes(b"%PDF")
    repo.update_application(conn, app_id, cover_path=app.cv_path.parent / "cover.pdf")

    def appliers(route: Route, *_: object) -> EmailApplier | None:
        return EmailApplier(PROFILE) if route == Route.EMAIL else None

    report = await apply(conn, appliers, no, check=open_, submit=SubmitSettings())
    assert report.stuck == 1 and status(conn, app_id) == Status.READY
    draft = email.message_from_bytes((app.cv_path.parent / "application.eml").read_bytes())
    assert draft["To"] == "jobs@acme.com" and "Backend Engineer" in draft["Subject"]
    names = [part.get_filename() for part in draft.walk() if part.get_filename()]
    assert names == ["cv.pdf", "cover.pdf"]


async def test_apply_reports_each_application(conn: sqlite3.Connection, tmp_path: Path) -> None:
    sent_id = ready(conn, tmp_path, job(conn))
    manual_id = ready(conn, tmp_path, job(conn, Platform.MANUAL, url="", company="Other Co"))
    fake = FakeApplier(
        ApplyOutcome(kind=OutcomeKind.DRY_RUN, filled=Filled(submit_selector="#s", summary="ok"))
    )
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await apply(conn, lambda *_: fake, no, check=open_, submit=SubmitSettings())
    assert seen[0].kind == "start" and seen[0].total == 2
    done = {e.application_id: e.result for e in seen if e.kind == "item" and e.result != "busy"}
    assert done == {sent_id: "ok", manual_id: "warn"}
    assert seen[-1].kind == "end" and seen[-1].text.startswith("applied 0, filled in 1")


async def test_an_unconfirmed_send_is_a_warning_because_it_needs_the_person(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    ready(conn, tmp_path, job(conn))
    fake = FakeApplier(ApplyOutcome(kind=OutcomeKind.UNCONFIRMED))
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await apply(conn, lambda *_: fake, no, check=open_, submit=SubmitSettings())
    assert [e.result for e in seen if e.kind == "item" and e.result != "busy"] == ["warn"]


async def test_apply_ends_its_stage_when_something_raises(conn: sqlite3.Connection, tmp_path: Path) -> None:
    ready(conn, tmp_path, job(conn))

    async def broken(url: str) -> Liveness:
        raise RuntimeError("no network")

    seen: list[progress.Event] = []
    with progress.reporting(seen.append), pytest.raises(RuntimeError):
        await apply(conn, lambda *_: None, no, check=broken, submit=SubmitSettings())
    assert (seen[-1].stage, seen[-1].kind, seen[-1].result) == ("apply_to_jobs", "end", "error")
    assert seen[-1].errors == ("RuntimeError: no network",)


# ── stopping ─────────────────────────────────────────────────────────────────


class SlowApplier(FakeApplier):
    """Stops for a moment while filling, and again after the send is approved."""

    def __init__(self) -> None:
        super().__init__(ApplyOutcome(kind=OutcomeKind.SUBMITTED, evidence="confirmed"))
        self.filling, self.sending, self.sent = asyncio.Event(), asyncio.Event(), asyncio.Event()
        self.filled = asyncio.Event()

    async def apply(self, ctx: ApplyContext, approve: object) -> ApplyOutcome:
        self.filling.set()
        await self.filled.wait()
        if await approve(Filled(submit_selector="#send")):  # type: ignore[operator]
            self.sending.set()
            await self.sent.wait()
        return self.outcome


async def test_an_open_form_holds_the_application_and_a_stop_lets_it_go(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = ready(conn, tmp_path, job(conn))
    slow = SlowApplier()
    rules = SubmitSettings()
    going = asyncio.create_task(apply(conn, lambda *_: slow, no, check=open_, submit=rules, dry_run=False))
    await slow.filling.wait()
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.READY and app.filling_since is not None
    with pytest.raises(InvalidTransition, match="form open"):  # while a run is going
        repo.transition(conn, app_id, Status.SKIPPED, actor=Actor.HUMAN, going=True)
    going.cancel()
    with pytest.raises(asyncio.CancelledError):
        await going
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.READY and app.filling_since is None


@pytest.mark.parametrize("auto", [True, False])
async def test_a_stop_while_sending_waits_until_it_is_recorded(
    conn: sqlite3.Connection, tmp_path: Path, auto: bool
) -> None:
    first = ready(conn, tmp_path, job(conn), score=90)
    second = ready(conn, tmp_path, job(conn, source_id="2", company="Beta"), score=90)
    slow = SlowApplier()
    slow.filled.set()

    async def yes(filled: Filled) -> bool:
        return True

    async def work(task: Task) -> None:
        await fill(
            conn,
            lambda *_: slow,
            no if auto else yes,
            check=open_,
            submit=SubmitSettings(auto_submit=auto),
            dry_run=False,
            limit=None,
            only=None,
            hold=task.hold,
        )

    task = Task("apply", "apply")
    going = asyncio.create_task(task.main(work))
    await slow.sending.wait()
    assert task.stop()
    await asyncio.sleep(0.05)
    assert not going.done()  # it waits for the send
    slow.sent.set()
    with pytest.raises(asyncio.CancelledError):
        await going
    assert status(conn, first) == Status.SUBMITTED and status(conn, second) == Status.READY


async def test_ctrl_c_while_sending_leaves_it_to_the_person(conn: sqlite3.Connection, tmp_path: Path) -> None:
    app_id = ready(conn, tmp_path, job(conn), score=90)
    slow = SlowApplier()
    slow.filled.set()
    rules = SubmitSettings(auto_submit=True)
    going = asyncio.create_task(apply(conn, lambda *_: slow, no, check=open_, submit=rules, dry_run=False))
    await slow.sending.wait()
    going.cancel()
    with pytest.raises(asyncio.CancelledError):
        await going
    app = repo.get_application(conn, app_id)  # it may have gone: never filled in a second time
    assert app is not None and app.status == Status.SUBMITTED and not app.confirmed
    assert repo.pending(conn, repo.Stage.APPLY_TO_JOBS) == []


@pytest.mark.parametrize("error", ["usage limit", "crash"])
async def test_an_error_after_the_send_leaves_it_to_the_person(
    conn: sqlite3.Connection, tmp_path: Path, error: str
) -> None:
    first = ready(conn, tmp_path, job(conn), score=90)
    second = ready(conn, tmp_path, job(conn, source_id="2", company="Beta"), score=90)

    class Breaks(FakeApplier):
        async def apply(self, ctx: ApplyContext, approve: object) -> ApplyOutcome:
            await super().apply(ctx, approve)  # approved: the send control was pressed
            raise UsageLimitError("resets at 5pm") if error == "usage limit" else RuntimeError("page crashed")

    async def yes(filled: Filled) -> bool:
        return True

    report = await apply(
        conn,
        lambda *_: Breaks(ApplyOutcome(kind=OutcomeKind.FAILED), ask=True),
        yes,
        check=open_,
        submit=SubmitSettings(),
        dry_run=False,
    )
    app = repo.get_application(conn, first)  # it may have gone: never filled in a second time
    assert app is not None and app.status == Status.SUBMITTED and not app.confirmed
    run = repo.apply_runs_for(conn, first)[0]
    assert run.result == "unconfirmed" and "check whether it went" in run.reason
    if error == "usage limit":  # the run still ends there
        assert "5pm" in report.stopped and status(conn, second) == Status.READY


async def test_one_skipped_while_another_is_filled_is_left_alone(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    first, second = (ready(conn, tmp_path, job(conn, source_id=str(n), company=f"C{n}")) for n in (1, 2))
    filled: list[int] = []

    class SkipsTheOther(FakeApplier):
        async def apply(self, ctx, approve):  # noqa: ANN001, ANN202
            filled.append(ctx.application.id)
            repo.transition(conn, second, Status.SKIPPED, actor=Actor.HUMAN)
            return await super().apply(ctx, approve)

    fake = SkipsTheOther(ApplyOutcome(kind=OutcomeKind.FAILED, evidence="crash"))
    report = await apply(conn, lambda *_: fake, no, check=open_, submit=SubmitSettings())
    assert filled == [first] and report.failed == 1
    assert status(conn, second) == Status.SKIPPED


def test_names_and_phone_codes_are_answered_from_their_own_fields() -> None:
    from jobbot.domain.models import CandidateProfile

    me = CandidateProfile.model_validate(
        {
            "first_name": "Mei",
            "last_name": "Chen",
            "phone_country_code": "+44",
            "phone": "7700 900123",
        }
    )

    def value(question: str, options: list[str] | None = None) -> str | None:
        answer = from_profile(question, "text", options or [], me)
        return answer.value if answer else None

    assert value("First name") == "Mei" and value("Given name *") == "Mei"
    assert value("Last name") == "Chen" and value("Surname") == "Chen" and value("Family name") == "Chen"
    assert value("Full name") == "Mei Chen" and value("Name") == "Mei Chen"
    assert value("Company name") is None
    assert value("Mobile phone number") == "7700900123"  # the code is asked apart
    assert value("Phone country code", ["Canada (+1)", "United Kingdom (+44)", "Jersey (+441534)"]) == (
        "United Kingdom (+44)"
    )


@pytest.mark.parametrize(
    "question", ["What is your notice period?", "When can you start?", "Earliest start date"]
)
def test_the_notice_period_answers_every_way_of_asking_it(question: str) -> None:
    answer = from_profile(question, "text", [], PROFILE)
    assert answer is not None and answer.value == "2 weeks"


@pytest.mark.parametrize(
    ("rights", "expected"),
    [
        ({"work_rights": "Citizen", "needs_sponsorship": "no"}, "Yes"),
        ({"work_rights": "Student visa", "needs_sponsorship": "yes"}, None),
        ({"needs_sponsorship": "yes"}, None),
        ({"needs_sponsorship": "no"}, None),
        ({"work_rights": "Citizen"}, None),
        ({}, None),
    ],
)
def test_the_right_to_work_is_claimed_only_when_the_profile_settles_it(
    rights: dict[str, str], expected: str | None
) -> None:
    me = CandidateProfile.model_validate(rights)
    answer = from_profile("Are you authorized to work here?", "radio", ["Yes", "No"], me)
    assert (answer.value if answer else None) == expected
