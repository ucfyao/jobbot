"""Apply: each ready application, through the applier its route names.

Before opening a form, the posting is checked (liveness, right before applying): a closed one is
skipped. Routing is apply/router.py. The applier fills the form and stops at the send button; it sends
only when `approve` says so, which is the person, or the auto-submit rule in settings (a score at least
`auto_min_score` and, by default, no risk flags). In dry-run nothing is ever sent.

A try is not a status change. The application stays ready while jobbot has its form open
(`repo.start_filling`, which keeps the person's hands off it), and every try is kept in `apply_runs`.
It changes status when a step is done for good:
- the send is approved: submitted at once, before Send is pressed, and unconfirmed until the page
  confirms it. Whatever happens next (no confirmation, an error, a stop), it has gone or may have, so it
  is never filled in again. Only a page that shows nothing went (the send control did not respond)
  puts it back to ready.
- "Skip this job" at the form, or a closed posting: skipped.
Anything else leaves it ready: a dry run, Don't send, an error (tried again on the next run), or a form
jobbot could not fill (a captcha, a sign-in wall, a question only the person can answer, no way to fill
that site), which waits until the person asks for it again. With `need_letter`, one whose cover letter
could not be written is left ready too, rather than sent without it. When the daily `apply` quota or the
subscription limit is reached, the run stops.
"""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from collections.abc import Awaitable, Callable, Collection
from dataclasses import dataclass, field
from pathlib import Path
from textwrap import shorten

from jobbot.apply.base import (
    Applier,
    ApplyContext,
    ApplyOutcome,
    Approve,
    Filled,
    OutcomeKind,
    finished_cover,
)
from jobbot.apply.router import Route, route
from jobbot.db import repo
from jobbot.domain.ats import detect_ats
from jobbot.domain.models import Actor, Application, ApplyRun, Job, Status
from jobbot.domain.stages import Stage
from jobbot.domain.state import InvalidTransition
from jobbot.llm.provider import UsageLimitError
from jobbot.llm.quota import QuotaExceeded
from jobbot.llm.usage import calls_for
from jobbot.pipeline import progress
from jobbot.settings import SubmitSettings
from jobbot.sources.liveness import Liveness

log = logging.getLogger(__name__)

Check = Callable[[str], Awaitable[Liveness]]
Hold = Callable[[bool], bool]
Appliers = Callable[[Route, Job, Application], Applier | None]


@dataclass
class ApplyReport:
    submitted: int = 0
    unconfirmed: int = 0  # of them, sent without a confirmation
    filled: int = 0  # reached the send button and stopped (dry-run, declined)
    stuck: int = 0  # jobbot could not fill the form: it waits for the person
    skipped: int = 0
    closed: int = 0
    failed: int = 0
    lines: list[str] = field(default_factory=list)
    stopped: str = ""  # why the run stopped early (quota)

    def summary(self, dry_run: bool) -> str:
        return (
            f"applied {self.submitted}"
            + (f" ({self.unconfirmed} without a confirmation)" if self.unconfirmed else "")
            + f", filled in {self.filled}, could not fill {self.stuck}, "
            f"skipped {self.skipped}, closed {self.closed}, failed {self.failed}"
            + (" (dry run: nothing sent)" if dry_run else "")
        )

    def brief_lines(self, dry_run: bool) -> list[str]:
        """For the brief: the totals, then one line per application."""
        return [f"apply: {self.summary(dry_run)}", *self.lines]


def auto_approves(rules: SubmitSettings, score: int | None, risk_flags: list[str]) -> bool:
    """Whether to send without asking. One with something to check always waits for the person."""
    return rules.auto_submit and score is not None and score >= rules.auto_min_score and not risk_flags


def _move(conn: sqlite3.Connection, app_id: int, *path: Status, note: str = "") -> None:
    for target in path:
        repo.transition(conn, app_id, target, actor=Actor.SYSTEM, note=note)


def outcome_note(outcome: ApplyOutcome) -> str:
    """What the applier said about the form: the evidence, why it stopped, or, filled, its own notes."""
    if outcome.evidence:
        return outcome.evidence
    if outcome.blocked:
        return outcome.blocked.detail
    return outcome.filled.summary if outcome.filled else ""


SENDING = "Send pressed: waiting for its confirmation"


def settle(
    conn: sqlite3.Connection, app: Application, outcome: ApplyOutcome, report: ApplyReport, *, sent: bool
) -> str:
    """Record what the outcome settles (`sent`: the send was approved, so the application is already
    submitted); return a one-line summary."""
    kind = outcome.kind
    note = outcome_note(outcome)
    if kind == OutcomeKind.SUBMITTED:
        repo.confirm_sent(conn, app.id, note or "the page confirmed it", actor=Actor.SYSTEM)
        report.submitted += 1
    elif kind == OutcomeKind.UNCONFIRMED:
        report.submitted += 1
        report.unconfirmed += 1
    elif kind in (OutcomeKind.DRY_RUN, OutcomeKind.DECLINED):
        report.filled += 1
    elif kind == OutcomeKind.SKIPPED:
        _move(conn, app.id, Status.SKIPPED, note=note)
        report.skipped += 1
    else:
        if sent:  # the applier saw that nothing went, e.g. the send control did not respond
            _move(conn, app.id, Status.READY, note=f"nothing was sent: {note}".rstrip(": "))
        if kind == OutcomeKind.BLOCKED:
            report.stuck += 1
        else:
            report.failed += 1
    return f"{kind.value}: {shorten(note, 300, placeholder='…')}" if note else kind.value


_OUTCOME_RESULT: dict[OutcomeKind, progress.Result] = {
    OutcomeKind.SUBMITTED: "ok",
    OutcomeKind.UNCONFIRMED: "warn",  # sent, no confirmation: the person looks for an email
    OutcomeKind.DRY_RUN: "ok",
    OutcomeKind.DECLINED: "ok",
    OutcomeKind.SKIPPED: "skip",
    OutcomeKind.BLOCKED: "error",
    OutcomeKind.FAILED: "error",
}


def _said(report: ApplyReport, result: progress.Result, app_id: int, label: str, who: str, text: str) -> None:
    """One line of the report (`label`: "12 Acme — Engineer"), also as a progress event (`who`)."""
    report.lines.append(f"{label}: {text}")
    progress.item(Stage.APPLY_TO_JOBS, result, text, application_id=app_id, label=who)


async def apply(
    conn: sqlite3.Connection,
    appliers: Appliers,
    approve: Approve,
    *,
    check: Check,
    submit: SubmitSettings,
    dry_run: bool = True,
    limit: int | None = 20,
    only: Collection[int] | None = None,
    need_letter: bool = False,
) -> ApplyReport:
    """`fill` on its own, outside runner.run: it ends its own stage, also when something raises."""
    try:
        report = await fill(
            conn,
            appliers,
            approve,
            check=check,
            submit=submit,
            dry_run=dry_run,
            limit=limit,
            only=only,
            need_letter=need_letter,
        )
    except Exception as error:
        progress.stage_end(
            Stage.APPLY_TO_JOBS, "failed", errors=[f"{type(error).__name__}: {error}"], failed=True
        )
        raise
    progress.stage_end(Stage.APPLY_TO_JOBS, report.summary(dry_run), stopped=report.stopped)
    return report


def _unknown(error: Exception) -> ApplyOutcome:
    """An error after the send was approved: it may have gone, so it must not go back to ready."""
    evidence = f"stopped while sending: check whether it went ({str(error)[:300]})"
    return ApplyOutcome(kind=OutcomeKind.UNCONFIRMED, evidence=evidence)


def _never_held(_on: bool) -> bool:
    return False


async def fill(
    conn: sqlite3.Connection,
    appliers: Appliers,
    approve: Approve,
    *,
    check: Check,
    submit: SubmitSettings,
    dry_run: bool,
    limit: int | None,
    only: Collection[int] | None,
    need_letter: bool = False,
    hold: Hold = _never_held,
) -> ApplyReport:
    """Every ready application (or those of `only`) through its applier.

    `hold(True)` is called once a send is approved and `hold(False)` once its outcome is recorded: a stop
    waits in between, as nobody could tell afterwards whether the application went. Each returns whether a
    stop is wanted; the run then ends with CancelledError, as a stop at any other point does."""
    report = ApplyReport()
    apps = repo.pending(conn, Stage.APPLY_TO_JOBS, limit, only=only, with_letter=need_letter)
    progress.expect(Stage.APPLY_TO_JOBS, len(apps))
    if need_letter:
        waiting = repo.pending(conn, Stage.APPLY_TO_JOBS, None, only=only)
        if missing := sum(app.cover_path is None for app in waiting):
            text = f"{missing} kept ready: no cover letter could be written yet"
            report.lines.append(text)
            progress.item(Stage.APPLY_TO_JOBS, "info", text)
    for listed in apps:
        # The list was read before the first form, and a form takes minutes: the person may have skipped
        # this one since, or changed its letter.
        app = repo.get_application(conn, listed.id)
        job = repo.get_job(conn, listed.job_id)
        if app is None or job is None or app.cv_path is None:
            continue
        if app.status != Status.READY:
            who = progress.job_label(job.company, job.title)
            progress.item(Stage.APPLY_TO_JOBS, "skip", progress.MOVED_ON, application_id=app.id, label=who)
            continue
        label = f"{app.id} {job.company} — {job.title}"
        who = progress.job_label(job.company, job.title)
        target = job.apply_url or job.url
        closed = bool(target) and await check(target) == Liveness.CLOSED
        now = repo.get_application(conn, app.id)
        if now is None or now.status != Status.READY:  # the check took a moment too
            progress.item(Stage.APPLY_TO_JOBS, "skip", progress.MOVED_ON, application_id=app.id, label=who)
            continue
        if closed:
            repo.mark_closed(conn, job.id)
            _move(conn, app.id, Status.SKIPPED, note="the posting is closed")
            report.closed += 1
            _said(report, "skip", app.id, label, who, "closed")
            continue
        which = route(job, submit.by_hand_sites)
        applier = appliers(which, job, app) if which != Route.MANUAL else None
        if applier is None and which == Route.EASY_APPLY:
            _said(
                report,
                "warn",
                app.id,
                label,
                who,
                "kept ready (no LinkedIn session: run `jobbot login linkedin`)",
            )
            continue
        if applier is None:
            if not target:
                why = "no link to apply to"
            elif which == Route.MANUAL:
                why = "a site you apply to yourself"
            else:
                why = f"{job.ats} form: no applier for it"
            tried = ApplyRun(application_id=app.id, applier="none", result="blocked", reason=why)
            repo.record_apply_run(conn, tried)
            report.stuck += 1
            _said(report, "warn", app.id, label, who, f"apply yourself ({why}) {target}".rstrip())
            continue

        sending = False
        evaluation = repo.latest_evaluation(conn, job.id)
        score = evaluation.score if evaluation else None

        async def decide(
            filled: Filled, score: int | None = score, flags: list[str] = app.risk_flags, app_id: int = app.id
        ) -> bool:
            nonlocal sending
            if not (auto_approves(submit, score, flags) or await approve(filled)):
                return False
            if hold(True):  # stopped at the very moment it was approved
                raise asyncio.CancelledError
            try:  # recorded before Send is pressed, so that nothing can fill it in again
                repo.transition(
                    conn, app_id, Status.SUBMITTED, actor=Actor.SYSTEM, note=SENDING, confirmed=False
                )
            except InvalidTransition:
                hold(False)
                return False
            sending = True
            return True

        letter = finished_cover(app.cover_path)
        if app.cover_path and letter is None:
            progress.item(
                Stage.APPLY_TO_JOBS,
                "warn",
                "the cover letter still has a [TODO]: it is left out",
                application_id=app.id,
                label=who,
            )
        ctx = ApplyContext(
            application=app, job=job, cv_path=Path(app.cv_path), cover_path=letter, dry_run=dry_run
        )
        progress.item(Stage.APPLY_TO_JOBS, "busy", "filling the form", application_id=app.id, label=who)
        repo.start_filling(conn, app.id)
        try:
            with calls_for(app.id):
                outcome = await applier.apply(ctx, decide)
        except (QuotaExceeded, UsageLimitError) as error:
            report.stopped = str(error)
            if not sending:
                repo.stop_filling(conn, app.id)
                _said(report, "warn", app.id, label, who, f"kept ready ({error})")
                break
            outcome = _unknown(error)
        except asyncio.CancelledError:
            # Ctrl-C in the terminal (a stop from the dashboard waits for a send): one already sent stays
            # submitted, unconfirmed; any other stays ready.
            repo.stop_filling(conn, app.id)
            raise
        except Exception as error:  # a browser crash must not lose the application's place
            log.exception("applier %s failed", applier.name)
            outcome = (
                _unknown(error)
                if sending
                else ApplyOutcome(kind=OutcomeKind.FAILED, evidence=str(error)[:300])
            )
        repo.stop_filling(conn, app.id)
        run = getattr(applier, "run", None)
        if external := getattr(run, "external_url", None):
            repo.set_apply_target(conn, job.id, external, detect_ats(external))
        run_id = repo.record_apply_run(
            conn,
            ApplyRun(
                application_id=app.id,
                applier=applier.name,
                result=outcome.kind.value,
                reason=outcome_note(outcome),
                steps=stage.steps if (stage := outcome.filled or outcome.blocked) else 0,
                trace_dir=outcome.trace_dir,
                screenshot=outcome.screenshot,
            ),
        )
        for given in getattr(run, "answers", []):
            repo.log_answer(conn, app.id, given.question, given.answer, given.source, run_id)
        _said(
            report,
            _OUTCOME_RESULT.get(outcome.kind, "error"),
            app.id,
            label,
            who,
            settle(conn, app, outcome, report, sent=sending),
        )
        if sending and hold(False):
            raise asyncio.CancelledError
        if report.stopped:
            break
    return report
