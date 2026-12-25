"""`jobbot run`: pipeline stages in order, one after another.

Stages are put in STAGE_ORDER whatever order they are named in. A stage that fails is recorded and the
next one runs. A stage that reaches its own daily cap stops alone: the stages after it
still use their own caps. When a program reaches its subscription limit, the stages that use it stop before
calling it until it is back; those that use the other program go on (llm/quota.py).

A run is given the steps it is to do; `complete` adds the stages those need to be whole on their own, so
that any step can be run alone and the settings, not the caller, say what comes with it.

Two stages run only when asked for by name: `approve_cvs`, which looks at every CV in review, so `all`
leaves it out; and `apply`, which needs the person and is a stage of dashboard runs only (`jobbot apply` in
the terminal), so it is never scheduled.
"""

from __future__ import annotations

import asyncio
import logging
import sqlite3
from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from jobbot.domain.stages import Stage, title
from jobbot.pipeline import progress
from jobbot.settings import Settings

if TYPE_CHECKING:
    from jobbot.llm.client import LLM

log = logging.getLogger(__name__)

DASHBOARD_ORDER = tuple(Stage)
STAGE_ORDER = tuple(stage for stage in Stage if stage != Stage.APPLY_TO_JOBS)
DEFAULT_STAGES = (
    Stage.FIND_JOBS,
    Stage.READ_POSTINGS,
    Stage.SCORE_JOBS,
    Stage.TAILOR_CVS,
    Stage.CHECK_REPLIES,
)


@dataclass
class StageResult:
    name: str
    summary: str = ""
    errors: list[str] = field(default_factory=list)
    stopped: str = ""  # the quota or subscription limit ended it
    data: object = None  # the stage's own report
    details: list[str] = field(default_factory=list)  # more lines for the brief


@dataclass
class RunReport:
    stages: list[StageResult] = field(default_factory=list)
    stopped: str = ""

    def lines(self) -> list[str]:
        out = []
        for stage in self.stages:
            out.append(
                f"{title(stage.name)}: {stage.summary}"
                + (f" — {len(stage.errors)} errors" if stage.errors else "")
            )
            out += stage.details
        return out


StageFn = Callable[[], Awaitable[StageResult]]


class UnknownStage(ValueError):
    pass


def resolve(names: Sequence[str] | None, order: Sequence[str] = STAGE_ORDER) -> list[str]:
    """The named stages in pipeline order; none named means the default set, `all` every stage but
    `approve_cvs`, which has to be named."""
    if not names:
        return list(DEFAULT_STAGES)
    if "all" in names:
        return [name for name in STAGE_ORDER if name != Stage.APPROVE_CVS or name in names]
    unknown = [name for name in names if name not in order]
    if unknown:
        raise UnknownStage(f"unknown stage(s) {', '.join(unknown)}; choose from {', '.join(order)}, all")
    return [name for name in order if name in names]


def run_label(names: Sequence[str]) -> str:
    """What a run of these stages is called in the history: "run: Find jobs, Score jobs"."""
    return f"run: {', '.join(title(name) for name in names)}"


def complete(names: Sequence[str], settings: Settings, *, letters: bool = True) -> list[str]:
    """The stages in pipeline order, with what they need to be whole on their own: a posting is read before
    it is scored, and with `settings.writes_letters` the letters still missing are written after the CVs and
    before the forms. `letters=False`: the person wants the forms filled with what there is."""
    wanted = set(names)
    if Stage.SCORE_JOBS in wanted:
        wanted.add(Stage.READ_POSTINGS)
    if letters and settings.writes_letters and wanted & {Stage.TAILOR_CVS, Stage.APPLY_TO_JOBS}:
        wanted.add(Stage.WRITE_COVER_LETTERS)
    return [name for name in DASHBOARD_ORDER if name in wanted]


async def run(names: Sequence[str], stages: Mapping[str, StageFn]) -> RunReport:
    report = RunReport()
    for name in names:
        progress.stage_start(name)
        try:
            result = await stages[name]()
        except asyncio.CancelledError:
            progress.stage_end(name, "stopped", stopped="stopped by you")
            raise
        except Exception as error:  # one stage failing must not lose the rest of the run
            log.exception("stage %s failed", name)
            result = StageResult(name, summary="failed", errors=[f"{type(error).__name__}: {error}"])
        progress.stage_end(
            name,
            result.summary,
            errors=result.errors,
            stopped=result.stopped,
            failed=result.summary == "failed",
        )
        report.stages.append(result)
        if result.stopped:
            stop = f"{title(name)}: {result.stopped}"
            report.stopped = f"{report.stopped}; {stop}" if report.stopped else stop
    return report


def build_stages(
    settings: Settings, conn: sqlite3.Connection, only: Collection[int] | None = None
) -> dict[str, StageFn]:
    """Each stage wired as its CLI command wires it. With `only`, the stages that work on applications take
    just those, and the limit per run does not count: the person chose them."""
    from jobbot.browser.render import render_page
    from jobbot.facts.profile import load_material
    from jobbot.llm.client import LLM
    from jobbot.pipeline import approve, cover, discover, draft, enrich, score, track
    from jobbot.settings import load_employers
    from jobbot.sources.common import Http
    from jobbot.sources.registry import build_sources

    llm = LLM(settings, conn)

    async def run_discover() -> StageResult:
        async with Http() as http:
            sources, notes = build_sources(
                settings,
                load_employers(),
                http,
                llm=llm,
            )
            got = await discover.discover(conn, sources, settings.search)
        errors = [f"{s.name}: {e}" for s in got.sources for e in s.errors]
        summary = f"{got.new} new postings" + (f" (note: {'; '.join(notes)})" if notes else "")
        return StageResult(Stage.FIND_JOBS, summary, errors=errors, data=got)

    async def run_enrich() -> StageResult:
        async with Http() as http:
            got = await enrich.enrich(conn, http, render=render_page, llm=llm, only=only)
        summary = f"{got.enriched} enriched"
        if got.waiting:
            summary += f", {got.waiting} still waiting"
        if got.no_description:  # not scored until one is pasted on the job
            summary += f"; {got.no_description} without a description, paste it on the job to score it"
        return StageResult(Stage.READ_POSTINGS, summary, got.errors, data=got)

    async def run_score() -> StageResult:
        got = await score.score(
            conn, llm, load_material(), settings.gate, only=only, queries=settings.search.queries
        )
        summary = f"{got.scored + got.gated_out} scored: {got.scored} a match, {got.gated_out} not a match"
        if got.waiting:
            summary += f"; {got.waiting} still waiting"
        return StageResult(Stage.SCORE_JOBS, summary, got.errors, got.stopped, data=got)

    async def run_draft() -> StageResult:
        got = await draft.draft(
            conn,
            llm,
            load_material(),
            settings.draft,
            settings.data.output,
            limit=settings.gate.max_drafts_per_run if only is None else None,
            only=only,
            paper=settings.paper,
            submit=settings.submit,
        )
        approved = f", {got.approved} approved" if got.approved else ""
        return StageResult(
            Stage.TAILOR_CVS,
            f"{got.drafted} drafted, {got.flagged} with risk flags{approved}",
            got.errors,
            got.stopped,
            data=got,
        )

    async def run_approve() -> StageResult:
        got = approve.approve(conn, settings.submit, only=only)
        return StageResult(Stage.APPROVE_CVS, f"{got.approved} approved, {got.kept} left for you", data=got)

    async def run_cover() -> StageResult:
        limit = 20 if only is None else None
        got = await cover.cover(
            conn, llm, load_material(), settings.draft, limit=limit, only=only, paper=settings.paper
        )
        return StageResult(
            Stage.WRITE_COVER_LETTERS,
            f"{got.written} cover letter{'' if got.written == 1 else 's'}",
            got.errors,
            got.stopped,
            data=got,
        )

    async def run_track() -> StageResult:
        mail, mail_errors, mail_stopped = await _read_mail(conn, llm, settings)
        got = track.track(conn, settings.track)
        summary = f"{len(got.follow_ups)} to follow up, {got.ghosted} without a reply"
        return StageResult(Stage.CHECK_REPLIES, f"{mail}{summary}", mail_errors, mail_stopped, data=got)

    return {
        Stage.FIND_JOBS: run_discover,
        Stage.READ_POSTINGS: run_enrich,
        Stage.SCORE_JOBS: run_score,
        Stage.TAILOR_CVS: run_draft,
        Stage.APPROVE_CVS: run_approve,
        Stage.WRITE_COVER_LETTERS: run_cover,
        Stage.CHECK_REPLIES: run_track,
    }


async def _read_mail(conn: sqlite3.Connection, llm: LLM, settings: Settings) -> tuple[str, list[str], str]:
    """Read new recruiting emails first when Gmail is connected: (summary prefix, errors, stopped)."""
    import httpx

    from jobbot.mail import gmail
    from jobbot.mail.sync import sync

    profiles = settings.data.profiles
    if gmail.read_token(profiles) is None:
        return "", [], ""
    try:
        async with httpx.AsyncClient(timeout=30) as http:
            got = await sync(
                conn, gmail.Gmail(gmail.load_client(profiles), profiles, http), llm, settings.mail
            )
    except (gmail.GmailError, httpx.HTTPError) as error:
        return "", [f"gmail: {error}"], ""
    changed = f" ({', '.join(got.changed)})" if got.changed else ""
    prefix = (
        f"{got.read} emails read, {len(got.changed)} changed a status{changed}, {got.pending} to confirm; "
    )
    return prefix, got.errors, got.stopped


def brief_after(conn: sqlite3.Connection, settings: Settings, report: RunReport) -> tuple[str, list[str]]:
    """Write the brief for a finished run and send it to every channel: (summary, channel problems)."""
    from jobbot.notify import report_run
    from jobbot.pipeline.track import TrackReport

    tracked = next((s.data for s in report.stages if isinstance(s.data, TrackReport)), None)
    return report_run(conn, settings, report.lines(), tracked.follow_ups if tracked else (), report.stopped)
