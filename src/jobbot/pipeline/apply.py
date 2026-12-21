"""Apply: each ready application, through the applier its route names.

Before opening a form, the posting is checked (liveness, right before applying): a closed one is
skipped. Routing is apply/router.py. The applier fills the form and stops at the send button; it sends
only when `approve` says so, which is the person, or the auto-submit rule in settings (a score at least
`auto_min_score` and, by default, no risk flags). In dry-run nothing is ever sent.

Outcome → status: submitted; sent but unconfirmed → needs_manual; filled in dry-run, declined or kept
for later → ready; skipped → skipped; a captcha, sign-in wall or broken page → blocked; any other stop
(a question only the person can answer, a stuck form) → needs_manual; an error → ready, to retry.
When the daily `apply` quota or the subscription limit is reached, the application stays ready and the
run stops. After the send was approved, neither goes back to ready: it may have gone → needs_manual.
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
from jobbot.apply.router import Route, Sites, route
from jobbot.db import repo
from jobbot.domain.ats import detect_ats
from jobbot.domain.models import Actor, Application, ApplyRun, BlockReason, Job, Status
from jobbot.llm.provider import UsageLimitError
from jobbot.llm.quota import QuotaExceeded
from jobbot.pipeline import progress
from jobbot.settings import SubmitSettings
from jobbot.sources.liveness import Liveness

log = logging.getLogger(__name__)

Check = Callable[[str], Awaitable[Liveness]]
Hold = Callable[[bool], bool]
Appliers = Callable[[Route, Job, Application], Applier | None]
WALLS = (BlockReason.CAPTCHA, BlockReason.LOGIN, BlockReason.BROKEN_PAGE)


@dataclass
class ApplyReport:
    submitted: int = 0
    filled: int = 0  # reached the send button and stopped (dry-run, declined, later)
    needs_manual: int = 0
    blocked: int = 0
    skipped: int = 0
    closed: int = 0
    failed: int = 0
    lines: list[str] = field(default_factory=list)
    stopped: str = ""  # why the run stopped early (quota)

    def summary(self, dry_run: bool) -> str:
        return (
            f"applied {self.submitted}, filled in {self.filled}, "
            f"your turn {self.needs_manual + self.blocked}, "
            f"skipped {self.skipped}, closed {self.closed}, failed {self.failed}"
            + (" (dry run: nothing sent)" if dry_run else "")
        )

    def brief_lines(self, dry_run: bool) -> list[str]:
        """For the brief: the totals, then one line per application."""
        return [f"apply: {self.summary(dry_run)}", *self.lines]


def auto_approves(rules: SubmitSettings, score: int | None, risk_flags: list[str]) -> bool:
    if not rules.auto_submit or score is None or score < rules.auto_min_score:
        return False
    return not (rules.auto_require_no_risk_flags and risk_flags)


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


def settle(conn: sqlite3.Connection, app: Application, outcome: ApplyOutcome, report: ApplyReport) -> str:
    """Move the application (now filling) to where the outcome leaves it; return a one-line summary."""
    kind = outcome.kind
    note = outcome_note(outcome)
    if kind == OutcomeKind.SUBMITTED:
        _move(conn, app.id, Status.AWAITING_SUBMIT, Status.SUBMITTED, note=note)
        report.submitted += 1
    elif kind == OutcomeKind.UNCONFIRMED:
        _move(conn, app.id, Status.AWAITING_SUBMIT, Status.NEEDS_MANUAL, note=note)
        report.needs_manual += 1
    elif kind in (OutcomeKind.DRY_RUN, OutcomeKind.DECLINED):
        path = (Status.AWAITING_SUBMIT, Status.READY) if outcome.filled else (Status.READY,)
        _move(conn, app.id, *path, note=note or kind.value)
        report.filled += 1
    elif kind == OutcomeKind.SKIPPED:
        _move(conn, app.id, Status.READY, Status.SKIPPED, note=note)
        report.skipped += 1
    elif kind == OutcomeKind.BLOCKED and outcome.blocked and outcome.blocked.reason in WALLS:
        _move(conn, app.id, Status.BLOCKED, note=note)
        report.blocked += 1
    elif kind == OutcomeKind.BLOCKED:
        _move(conn, app.id, Status.NEEDS_MANUAL, note=note)
        report.needs_manual += 1
    else:
        _move(conn, app.id, Status.READY, note=note or "error, to retry")
        report.failed += 1
    return f"{kind.value}: {shorten(note, 300, placeholder='…')}" if note else kind.value


_OUTCOME_RESULT: dict[OutcomeKind, progress.Result] = {
    OutcomeKind.SUBMITTED: "ok",
    OutcomeKind.UNCONFIRMED: "warn",  # sent, no confirmation: needs the person
    OutcomeKind.DRY_RUN: "ok",
    OutcomeKind.DECLINED: "ok",
    OutcomeKind.SKIPPED: "skip",
    OutcomeKind.BLOCKED: "error",
    OutcomeKind.FAILED: "error",
}


def _said(report: ApplyReport, result: progress.Result, app_id: int, label: str, who: str, text: str) -> None:
    """One line of the report (`label`: "12 Acme — Engineer"), also as a progress event (`who`)."""
    report.lines.append(f"{label}: {text}")
    progress.item("apply", result, text, application_id=app_id, label=who)


async def apply(
    conn: sqlite3.Connection,
    appliers: Appliers,
    approve: Approve,
    *,
    sites: Sites,
    check: Check,
    submit: SubmitSettings,
    dry_run: bool = True,
    limit: int | None = 20,
    only: Collection[int] | None = None,
) -> ApplyReport:
    """`fill` on its own, outside runner.run: it ends its own stage, also when something raises."""
    try:
        report = await fill(
            conn,
            appliers,
            approve,
            sites=sites,
            check=check,
            submit=submit,
            dry_run=dry_run,
            limit=limit,
            only=only,
        )
    except Exception as error:
        progress.stage_end("apply", "failed", errors=[f"{type(error).__name__}: {error}"], failed=True)
        raise
    progress.stage_end("apply", report.summary(dry_run), stopped=report.stopped)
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
    sites: Sites,
    check: Check,
    submit: SubmitSettings,
    dry_run: bool,
    limit: int | None,
    only: Collection[int] | None,
    hold: Hold = _never_held,
) -> ApplyReport:
    """Every ready application (or those of `only`) through its applier.

    `hold(True)` is called once a send is approved and `hold(False)` once its outcome is recorded: a stop
    waits in between, as nobody could tell afterwards whether the application went. Each returns whether a
    stop is wanted; the run then ends with CancelledError, as a stop at any other point does."""
    report = ApplyReport()
    apps = repo.pending(conn, repo.Stage.APPLY, limit, only=only)
    progress.expect("apply", len(apps))
    for listed in apps:
        # The list was read before the first form, and a form takes minutes: the person may have skipped
        # this one since, or changed its letter.
        app = repo.get_application(conn, listed.id)
        job = repo.get_job(conn, listed.job_id)
        if app is None or job is None or app.cv_path is None:
            continue
        if app.status != Status.READY:
            who = progress.job_label(job.company, job.title)
            progress.item("apply", "skip", progress.MOVED_ON, application_id=app.id, label=who)
            continue
        label = f"{app.id} {job.company} — {job.title}"
        who = progress.job_label(job.company, job.title)
        target = job.apply_url or job.url
        closed = bool(target) and await check(target) == Liveness.CLOSED
        now = repo.get_application(conn, app.id)
        if now is None or now.status != Status.READY:  # the check took a moment too
            progress.item("apply", "skip", progress.MOVED_ON, application_id=app.id, label=who)
            continue
        if closed:
            repo.mark_closed(conn, job.id)
            _move(conn, app.id, Status.SKIPPED, note="the posting is closed")
            report.closed += 1
            _said(report, "skip", app.id, label, who, "closed")
            continue
        which = route(job, sites)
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
                why = "sites.yaml: manual only"
            else:
                why = f"{job.ats} form: no applier for it"
            _move(conn, app.id, Status.NEEDS_MANUAL, note=why)
            report.needs_manual += 1
            _said(report, "warn", app.id, label, who, f"your turn ({why}) {target}".rstrip())
            continue

        sending = False
        evaluation = repo.latest_evaluation(conn, job.id)
        score = evaluation.score if evaluation else None

        async def decide(
            filled: Filled, score: int | None = score, flags: list[str] = app.risk_flags
        ) -> bool:
            nonlocal sending
            if not (auto_approves(submit, score, flags) or await approve(filled)):
                return False
            if hold(True):  # stopped at the very moment it was approved
                raise asyncio.CancelledError
            sending = True
            return True

        letter = finished_cover(app.cover_path)
        if app.cover_path and letter is None:
            progress.item(
                "apply",
                "warn",
                "the cover letter still has a [TODO]: it is left out",
                application_id=app.id,
                label=who,
            )
        ctx = ApplyContext(
            application=app, job=job, cv_path=Path(app.cv_path), cover_path=letter, dry_run=dry_run
        )
        progress.item("apply", "busy", "filling the form", application_id=app.id, label=who)
        _move(conn, app.id, Status.FILLING)
        try:
            outcome = await applier.apply(ctx, decide)
        except (QuotaExceeded, UsageLimitError) as error:
            report.stopped = str(error)
            if not sending:
                _move(conn, app.id, Status.READY, note="quota reached")
                _said(report, "warn", app.id, label, who, f"kept ready ({error})")
                break
            outcome = _unknown(error)
        except asyncio.CancelledError:
            if sending:  # Ctrl-C in the terminal: a stop from the dashboard waits
                _move(conn, app.id, Status.NEEDS_MANUAL, note="stopped while sending: check whether it went")
            else:
                _move(conn, app.id, Status.READY, note="stopped")
            raise
        except Exception as error:  # a browser crash must not lose the application's place
            log.exception("applier %s failed", applier.name)
            outcome = (
                _unknown(error)
                if sending
                else ApplyOutcome(kind=OutcomeKind.FAILED, evidence=str(error)[:300])
            )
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
            settle(conn, app, outcome, report),
        )
        if sending and hold(False):
            raise asyncio.CancelledError
        if report.stopped:
            break
    return report
