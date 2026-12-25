"""jobbot command line. Every pipeline command works on the database; nothing passes through files."""

from __future__ import annotations

import asyncio
import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Literal

import click
import typer

from jobbot import paths
from jobbot.db.connect import connect
from jobbot.db.repo import add_discovered, count_by_status, known_job_note
from jobbot.domain.models import RawJob, Status
from jobbot.domain.stages import Stage
from jobbot.domain.state import WORDS
from jobbot.settings import ConfigError, Employers, Settings, load_employers, load_settings

if TYPE_CHECKING:
    from jobbot.apply.base import Filled
    from jobbot.db.run_log import RunLog
    from jobbot.facts.profile import Material
    from jobbot.facts.readiness import Blockers
    from jobbot.pipeline.discover import DiscoverReport
    from jobbot.pipeline.enrich import EnrichReport

app = typer.Typer(no_args_is_help=True, add_completion=False, help="Personal job-search automation.")

# What `jobbot init` writes, from src/jobbot/facts/templates: every file empty for the person to fill in.
TEMPLATES = (
    "settings.yaml",
    "profile.yaml",
    "answers.yaml",
    "employers.yaml",
    "preferences.md",
)


def _settings() -> Settings:
    try:
        return load_settings()
    except ConfigError as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error


@app.command()
def init(
    config_dir: Annotated[Path | None, typer.Option(help="Where to write config files.")] = None,
) -> None:
    """Create the config files, empty for you to fill in (existing files are kept), and the database."""
    from importlib import resources

    folder = config_dir or paths.config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    templates = resources.files("jobbot.facts").joinpath("templates")
    for name in TEMPLATES:
        target = folder / name
        if target.exists():
            typer.echo(f"kept    {target}")
            continue
        target.write_text(templates.joinpath(name).read_text(encoding="utf-8"), encoding="utf-8")
        typer.echo(f"created {target}")
    settings = load_settings(folder)
    settings.data.ensure()
    connect(settings.data.db).close()
    typer.echo(f"database {settings.data.db}")
    typer.echo(
        "\nNext: fill in your details. Start the dashboard (`jobbot serve`) and follow its setup list,"
        "\nor edit the files above. `jobbot config check` lists what is still missing."
    )


@app.command()
def status() -> None:
    """Applications per status."""
    settings = _settings()
    conn = connect(settings.data.db)
    counts = count_by_status(conn)
    conn.close()
    if not counts:
        typer.echo("No applications yet. Run `jobbot run` or `jobbot discover`.")
        return
    width = max(len(word) for word in WORDS.values())
    for word in dict.fromkeys(WORDS.values()):
        if count := sum(counts.get(item, 0) for item, said in WORDS.items() if said == word):
            typer.echo(f"{word:<{width}}  {count}")


def _blocked(stages: list[str]) -> Blockers:
    from jobbot.facts.readiness import blockers

    return blockers(stages)


def _print_blockers(found: Blockers) -> None:
    for error in found.errors:
        typer.secho(f"✗ {error}", fg=typer.colors.RED)
    for item in found.missing:
        typer.secho(f"○ {item.line()}", fg=typer.colors.YELLOW)


def _stop_if_blocked(stages: list[str]) -> None:
    """Refuse to start stages that would fail for a file that does not load or a fact not filled in."""
    found = _blocked(stages)
    if found:
        _print_blockers(found)
        raise typer.Exit(1)


def _employers() -> Employers:
    try:
        return load_employers()
    except ConfigError as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error


@app.command()
def discover(
    source: Annotated[
        list[str] | None, typer.Option("--source", "-s", help="Run only these sources (repeatable).")
    ] = None,
) -> None:
    """Find new postings on every enabled platform."""
    from jobbot.llm.client import LLM
    from jobbot.pipeline.discover import discover as run_discover
    from jobbot.sources.common import Http
    from jobbot.sources.registry import build_sources

    settings, employers = _settings(), _employers()
    _stop_if_blocked([Stage.FIND_JOBS])
    settings.data.ensure()
    conn = connect(settings.data.db)

    async def go() -> DiscoverReport:
        async with Http() as http:
            sources, notes = build_sources(
                settings,
                employers,
                http,
                llm=LLM(settings, conn),
                only=set(source) if source else None,
            )
            report = await run_discover(conn, sources, settings.search)
            report.notes = notes
            return report

    report = asyncio.run(go())
    conn.close()
    for note in report.notes:
        typer.secho(f"note  {note}", fg=typer.colors.YELLOW)
    for item in report.sources:
        typer.echo(
            f"{item.name:<12} found {item.found:>4}  new {item.new:>4}  known {item.known:>4}  "
            f"excluded {item.excluded:>3}"
        )
        for error in item.errors:
            typer.secho(f"             ! {error}", fg=typer.colors.RED)
    typer.echo(f"{report.new} new postings")


@app.command()
def enrich(
    limit: Annotated[int | None, typer.Option(help="At most this many jobs. Default: all waiting.")] = None,
    browser: Annotated[
        bool,
        typer.Option(help="Open pages in a browser; --no-browser uses plain requests."),
    ] = True,
) -> None:
    """Read the pages of jobs listed without a full description; identify the ATS from apply links."""
    from jobbot.browser.render import render_page
    from jobbot.llm.client import LLM
    from jobbot.pipeline.enrich import enrich as run_enrich
    from jobbot.sources.common import Http

    settings = _settings()
    settings.data.ensure()
    conn = connect(settings.data.db)

    async def go() -> EnrichReport:
        async with Http() as http:
            return await run_enrich(
                conn, http, render=render_page if browser else None, llm=LLM(settings, conn), limit=limit
            )

    report = asyncio.run(go())
    conn.close()
    typer.echo(
        f"checked {report.checked}  enriched {report.enriched}  pages read {report.pages_read}  "
        f"still without description {report.no_description}"
        + (f"  still waiting {report.waiting}" if report.waiting else "")
    )
    for error in report.errors:
        typer.secho(f"  ! {error}", fg=typer.colors.RED)


def _material() -> Material:
    from jobbot.facts.profile import load_material, master_warnings

    try:
        material = load_material()
    except ConfigError as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error
    for warning in master_warnings(material):
        typer.secho(
            f"  ? {warning} (masters disagree: fix the master or profile.yaml)", fg=typer.colors.YELLOW
        )
    return material


def _problems(errors: list[str], stopped: str) -> None:
    for error in errors:
        typer.secho(f"  ! {error}", fg=typer.colors.RED)
    if stopped:
        typer.secho(f"stopped: {stopped}", fg=typer.colors.YELLOW)


@app.command()
def score(
    limit: Annotated[
        int | None, typer.Option(help="At most this many jobs. Default: all waiting, up to the daily cap.")
    ] = None,
) -> None:
    """Score discovered jobs, pick a master CV for each, and gate out weak or suspicious ones."""
    from jobbot.llm.client import LLM
    from jobbot.pipeline.score import score as run_score

    settings = _settings()
    _stop_if_blocked([Stage.SCORE_JOBS])
    material = _material()
    conn = connect(settings.data.db)
    report = asyncio.run(
        run_score(
            conn, LLM(settings, conn), material, settings.gate, limit=limit, queries=settings.search.queries
        )
    )
    conn.close()
    typer.echo(
        f"scored {report.scored + report.gated_out}  a match {report.scored}  not a match {report.gated_out}"
        + (f"  still waiting {report.waiting}" if report.waiting else "")
    )
    _problems(report.errors, report.stopped)


@app.command()
def draft(
    limit: Annotated[int | None, typer.Option(help="Default: gate.max_drafts_per_run.")] = None,
) -> None:
    """Tailor a CV from the chosen master for every scored job (validated, then checked for fabrication)."""
    from jobbot.llm.client import LLM
    from jobbot.pipeline.draft import draft as run_draft

    settings = _settings()
    _stop_if_blocked([Stage.TAILOR_CVS])
    material = _material()
    settings.data.ensure()
    conn = connect(settings.data.db)
    report = asyncio.run(
        run_draft(
            conn,
            LLM(settings, conn),
            material,
            settings.draft,
            settings.data.output,
            limit=limit or settings.gate.max_drafts_per_run,
            paper=settings.paper,
            submit=settings.submit,
        )
    )
    typer.echo(
        f"drafted {report.drafted}  with risk flags {report.flagged}"
        + (f"  approved {report.approved}" if report.approved else "")
    )
    _problems(report.errors, report.stopped)
    if settings.writes_letters and report.approved:
        _write_covers(settings, conn)
    conn.close()


def _write_covers(settings: Settings, conn: sqlite3.Connection) -> None:
    from jobbot.llm.client import LLM
    from jobbot.pipeline.cover import cover as run_cover

    found = _blocked([Stage.WRITE_COVER_LETTERS])
    if found:  # after `review --ready`, the moves are kept; the letters wait for the missing facts
        typer.secho("no cover letters written yet:", fg=typer.colors.YELLOW)
        _print_blockers(found)
        return
    report = asyncio.run(
        run_cover(conn, LLM(settings, conn), _material(), settings.draft, paper=settings.paper)
    )
    typer.echo(f"cover letters {report.written}  with risk flags {report.flagged}")
    _problems(report.errors, report.stopped)


@app.command()
def review(
    ready: Annotated[list[int] | None, typer.Option("--ready", help="Application id to mark ready.")] = None,
    skip: Annotated[list[int] | None, typer.Option("--skip", help="Application id to skip.")] = None,
) -> None:
    """List drafted applications; --ready / --skip move them on. Ready ones get a cover letter."""
    from jobbot.db import repo
    from jobbot.domain.state import WORDS, InvalidTransition

    settings = _settings()
    conn = connect(settings.data.db)
    moves = [(app_id, "ready") for app_id in ready or []] + [(app_id, "skip") for app_id in skip or []]
    for app_id, decision in moves:
        try:
            moved = repo.decide(conn, app_id, decision)
            typer.echo(f"{app_id} -> {WORDS[moved.status]}")
        except (InvalidTransition, KeyError) as error:
            typer.secho(f"{app_id}: {error}", fg=typer.colors.RED)
    if settings.writes_letters and any(decision == "ready" for _, decision in moves):
        _write_covers(settings, conn)
    if not moves:
        for app in repo.list_applications(conn, [Status.DRAFTED]):
            job = repo.get_job(conn, app.job_id)
            evaluation = repo.latest_evaluation(conn, app.job_id)
            if job is None:
                continue
            score_text = f"{evaluation.score:>3}" if evaluation else "  -"
            typer.echo(f"{app.id:>5}  {score_text}  {job.company} — {job.title}")
            typer.echo(f"       {app.cv_path}")
            for flag in app.risk_flags:
                typer.secho(f"       ! {flag}", fg=typer.colors.YELLOW)
    conn.close()


@app.command()
def cover() -> None:
    """Write cover letters for ready applications that have none (review --ready does it too)."""
    settings = _settings()
    _stop_if_blocked([Stage.WRITE_COVER_LETTERS])
    conn = connect(settings.data.db)
    _write_covers(settings, conn)
    conn.close()


def _ask_send(filled: Filled) -> bool:
    typer.echo(f"\n  {filled.summary}: the form is filled, {len(filled.fields)} answers given")
    for question, answer in filled.fields.items():
        typer.echo(f"    {question[:60]}: {answer[:80]}")
    if filled.screenshot:
        typer.echo(f"    screenshot: {filled.screenshot}")
    return typer.confirm("  Send this application now?", default=False)


def _ask_manual(question: str) -> str:
    typer.echo(f"\n  needs your answer: {question[:100]}")
    return typer.prompt(
        "  Fill it in the browser, then type continue (or later / skip)",
        type=click.Choice(["continue", "later", "skip"]),
        default="continue",
    )


_TONES = {"ok": typer.colors.GREEN, "warn": typer.colors.YELLOW, "error": typer.colors.RED}


@contextmanager
def _recorded(db: Path, kind: str, label: str) -> Iterator[RunLog]:
    """Keep this command as a run in the history and print its events as they come.

    The log writes on a connection of its own: a rollback on the pipeline's would drop its rows."""
    from jobbot.db.run_log import RunLog
    from jobbot.pipeline import progress

    trigger = "schedule" if os.environ.get("JOBBOT_TRIGGER") == "schedule" else "cli"
    conn = connect(db, migrate=False)
    try:
        log = RunLog.start(conn, kind, label, trigger)

        def show(event: progress.Event) -> None:
            if text := progress.line(event, ids=True):
                typer.secho(text, fg=_TONES.get(event.result))
            if event.kind == "end":
                for error in event.errors:
                    typer.secho(f"  ! {error}", fg=typer.colors.RED)

        try:
            with progress.reporting(log, show):
                yield log
        except BaseException as error:
            log.finish(error=f"{type(error).__name__}: {error}" if str(error) else type(error).__name__)
            raise
        else:
            log.finish()
    finally:
        conn.close()


@app.command("apply")
def apply_cmd(
    dry_run: Annotated[bool, typer.Option("--dry-run/--live", help="Fill forms without sending.")] = True,
    limit: Annotated[int, typer.Option(help="At most this many applications.")] = 20,
) -> None:
    """Fill ready applications; send each only after your confirmation (never in --dry-run)."""
    from jobbot.apply.session import apply_ready
    from jobbot.db import repo
    from jobbot.pipeline import progress

    settings = _settings()
    _stop_if_blocked([Stage.APPLY_TO_JOBS])
    material = _material()
    conn = connect(settings.data.db)
    letters = settings.writes_letters
    if letters and repo.count_pending(conn, Stage.WRITE_COVER_LETTERS):
        _write_covers(settings, conn)

    async def approve(filled: Filled) -> bool:
        return await asyncio.to_thread(_ask_send, filled)

    async def manual(question: str) -> Literal["continue", "later", "skip"]:
        return await asyncio.to_thread(_ask_manual, question)  # type: ignore[return-value]

    with _recorded(settings.data.db, "apply", "apply (dry run)" if dry_run else "apply") as log:
        report = asyncio.run(
            apply_ready(
                settings,
                conn,
                material,
                approve=approve,
                manual=manual,
                dry_run=dry_run,
                limit=limit,
                need_letter=letters,
                warn=lambda text: progress.item(Stage.APPLY_TO_JOBS, "warn", text),
            )
        )
        from jobbot.notify import report_run

        _, problems = report_run(conn, settings, report.brief_lines(dry_run), stopped=report.stopped)
        log.summary = report.summary(dry_run)
    conn.close()
    for problem in problems:
        typer.secho(f"  ! {problem}", fg=typer.colors.YELLOW)
    typer.echo(report.summary(dry_run) + (f"\nstopped early: {report.stopped}" if report.stopped else ""))


@app.command()
def run(
    stages: Annotated[
        list[str] | None,
        typer.Argument(
            help=f"Stages: {', '.join(stage for stage in Stage if stage != Stage.APPLY_TO_JOBS)}; or all. "
            "Default: all, with the letters "
            "draft.cover_on_ready asks for."
        ),
    ] = None,
) -> None:
    """Run pipeline stages in order, then write the brief and send it where settings.notify says."""
    from jobbot.pipeline.runner import UnknownStage, brief_after, build_stages, complete, resolve, run_label
    from jobbot.pipeline.runner import run as run_stages

    try:
        names = resolve(stages)
    except UnknownStage as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error
    settings = _settings()
    names = complete(names, settings)
    found = _blocked(names)
    if found:
        # Stop before any stage rather than half way; the brief says why (a scheduled run has no terminal).
        from jobbot.notify import send

        text = "# jobbot: run not started\n\n"
        if found.errors:
            text += "Fix the config first (`jobbot config check`):\n\n"
            text += "".join(f"- {error}\n" for error in found.errors)
        else:
            text += "Fill these in first:\n\n" + "".join(f"- {item.line()}\n" for item in found.missing)
        summary = "fix the config" if found.errors else "fill in your details"
        send(settings, text, f"jobbot did not run: {summary}")
        _print_blockers(found)
        raise typer.Exit(1)
    settings.data.ensure()
    conn = connect(settings.data.db)
    with _recorded(settings.data.db, "run", run_label(names)) as log:
        report = asyncio.run(run_stages(names, build_stages(settings, conn)))
        summary, problems = brief_after(conn, settings, report)
        log.summary = summary
    conn.close()
    for problem in problems:
        typer.secho(f"  ! {problem}", fg=typer.colors.YELLOW)
    if report.stopped:
        typer.secho(f"stopped early: {report.stopped}", fg=typer.colors.YELLOW)
    typer.echo(summary)


@app.command("track")
def track_cmd(
    submitted: Annotated[list[int] | None, typer.Option("--submitted", help="You sent it by hand.")] = None,
    replied: Annotated[list[int] | None, typer.Option("--replied", help="The employer answered.")] = None,
    interview: Annotated[list[int] | None, typer.Option("--interview", help="An interview is set.")] = None,
    rejected: Annotated[list[int] | None, typer.Option("--rejected", help="A rejection came.")] = None,
    offer: Annotated[list[int] | None, typer.Option("--offer", help="An offer came.")] = None,
    note: Annotated[str, typer.Option(help="A note kept with the change.")] = "",
) -> None:
    """Enter news about applications; mark long-silent ones ghosted; list those due a follow-up."""
    from jobbot.domain.state import InvalidTransition
    from jobbot.pipeline.track import record, track

    settings = _settings()
    conn = connect(settings.data.db)
    news = {
        "submitted": submitted,
        "replied": replied,
        "interview": interview,
        "rejected": rejected,
        "offer": offer,
    }
    failed = 0
    for outcome, ids in news.items():
        for app_id in ids or []:
            try:
                typer.echo(f"{app_id} -> {record(conn, app_id, outcome, note)}")
            except KeyError:
                failed += 1
                typer.secho(f"{app_id}: no application with this id", fg=typer.colors.RED, err=True)
            except InvalidTransition as error:
                failed += 1
                typer.secho(f"{app_id}: {error}", fg=typer.colors.RED, err=True)
    report = track(conn, settings.track)
    conn.close()
    if report.ghosted:
        typer.echo(f"no reply: {report.ghosted} (nothing in {settings.track.ghost_days} days)")
    for item in report.follow_ups:
        typer.echo(f"follow up  {item.application_id:>5}  {item.company} — {item.title}  ({item.days} days)")
    if not report.follow_ups:
        typer.echo("nothing to follow up")
    if failed:  # the rest were recorded; the exit code says not all of them were
        raise typer.Exit(1)


@app.command()
def add(
    url_or_text: Annotated[str, typer.Argument(help="A posting URL, or '-' to read a JD from stdin.")],
    title: Annotated[str, typer.Option(help="Needed for a pasted JD or an unknown site.")] = "",
    company: Annotated[str, typer.Option(help="Needed for a pasted JD or an unknown site.")] = "",
    location: Annotated[str, typer.Option()] = "",
    url: Annotated[str, typer.Option(help="The posting's link, when the JD comes from stdin.")] = "",
) -> None:
    """Add a posting by hand (email, referral, social media)."""
    import sys

    from jobbot.domain.ats import initial_ats
    from jobbot.sources.base import SourceError
    from jobbot.sources.common import Http
    from jobbot.sources.manual import NeedsDetails, fetch_url, from_details

    settings = _settings()
    settings.data.ensure()

    async def read() -> RawJob:
        if url_or_text == "-":
            text = sys.stdin.read()
            return from_details(
                url=url or None, title=title, company=company, location=location, description=text
            )
        async with Http() as http:
            job = await fetch_url(http, url_or_text)
        return job or from_details(url=url_or_text, title=title, company=company, location=location)

    try:
        raw = asyncio.run(read())
    except (NeedsDetails, SourceError) as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error
    conn = connect(settings.data.db)
    job, created = add_discovered(conn, raw, ats=initial_ats(raw))
    note = "" if created else f" ({known_job_note(conn, job)})"
    conn.close()
    verb = "added" if created else "already known as"
    typer.echo(f"{verb} job {job.id}: {job.title} at {job.company}{note}")


@app.command()
def login(
    platform: Annotated[str, typer.Argument(help="linkedin | seek | indeed | gmail")],
    client: Annotated[
        Path | None, typer.Option(help="gmail: the OAuth client JSON downloaded from Google Cloud.")
    ] = None,
) -> None:
    """Sign in to a platform by hand in a visible browser and keep the session; gmail allows read access."""
    from jobbot.browser.login import START_URLS
    from jobbot.browser.login import login as run_login
    from jobbot.browser.session import state_file

    settings = _settings()
    settings.data.ensure()
    if platform == "gmail":
        from jobbot.mail import gmail

        try:
            if client is not None:
                gmail.save_client(settings.data.profiles, client.read_text(encoding="utf-8"))
            address = asyncio.run(
                gmail.authorize_here(
                    gmail.load_client(settings.data.profiles), settings.data.profiles, typer.echo
                )
            )
        except gmail.GmailError as error:
            typer.secho(str(error), fg=typer.colors.RED, err=True)
            raise typer.Exit(1) from error
        typer.echo(f"Gmail connected: {address} (read-only)")
        return
    if platform not in START_URLS:
        typer.secho(
            f"unknown platform {platform!r}; one of {', '.join([*START_URLS, 'gmail'])}", fg=typer.colors.RED
        )
        raise typer.Exit(1)
    signed_in = asyncio.run(run_login(platform, state_file(settings.data.profiles, platform), say=typer.echo))
    raise typer.Exit(0 if signed_in else 1)


@app.command()
def mail() -> None:
    """Read new recruiting emails from Gmail and update the applications they are about (also in track)."""
    import httpx

    from jobbot.llm.client import LLM
    from jobbot.mail import gmail
    from jobbot.mail.sync import MailReport, sync

    settings = _settings()
    conn = connect(settings.data.db)

    async def read() -> MailReport:
        profiles = settings.data.profiles
        async with httpx.AsyncClient(timeout=30) as http:
            box = gmail.Gmail(gmail.load_client(profiles), profiles, http)
            return await sync(conn, box, LLM(settings, conn), settings.mail)

    try:
        got = asyncio.run(read())
    except gmail.GmailError as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error
    finally:
        conn.close()
    typer.echo(f"{got.read} new emails read, {got.pending} for you to confirm on the dashboard")
    for line in got.changed:
        typer.echo(f"  ✓ {line}")
    for error in got.errors:
        typer.secho(f"  ✗ {error}", fg=typer.colors.RED)
    if got.stopped:
        typer.secho(f"stopped: {got.stopped}", fg=typer.colors.YELLOW)


@app.command()
def serve(
    open_browser: Annotated[bool, typer.Option("--open/--no-open", help="Open it in the browser.")] = True,
) -> None:
    """Start the local dashboard on 127.0.0.1 (settings.server.port, 8420 by default)."""
    from jobbot.server.app import serve as run_server

    try:
        run_server(_settings(), open_browser=open_browser)
    except ConfigError as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error


SMALL_SAMPLE = 5  # a rate over fewer applications than this is not shown


@app.command()
def stats(
    days: Annotated[int | None, typer.Option(help="Only jobs found in the last N days.")] = None,
    by: Annotated[
        str, typer.Option(help="Split by: source, ats, score, master, location, work_mode or query.")
    ] = "source",
) -> None:
    """The funnel from found to offer, with why applications stopped, and a breakdown by one dimension."""
    from jobbot.pipeline.stats import DIMENSIONS
    from jobbot.pipeline.stats import stats as read_stats

    if by not in DIMENSIONS:
        raise typer.BadParameter(f"pick one of {', '.join(DIMENSIONS)}", param_hint="--by")
    settings = _settings()
    conn = connect(settings.data.db)
    result = read_stats(conn, days)
    conn.close()

    def pct(n: int, of: int) -> str:
        return f"{round(100 * n / of)}%" if of >= SMALL_SAMPLE else "–"

    typer.echo(f"jobs found in the last {days} days" if days else "jobs found, all time")
    previous = None
    for step in result.funnel:
        share = f"{pct(step.count, previous):>5}" if previous is not None else "     "
        reasons = ", ".join(
            f"{r.text} {r.count}" + (" (in progress)" if r.waiting else "") for r in step.reasons
        )
        typer.echo(f"  {step.label:<16} {step.count:>5} {share}  {reasons}".rstrip())
        previous = step.count
    typer.echo(f"\nby {by}: found, passed the gate, sent, answered, interview")
    for row in result.by[by]:
        typer.echo(
            f"  {row.key[:28]:<28} {row.found:>5} {pct(row.passed, row.found):>5} {row.sent:>5}"
            f" {pct(row.answered, row.sent):>5} {pct(row.interviews, row.sent):>5}"
        )
    typer.echo(f"(a rate over fewer than {SMALL_SAMPLE} shows as –)")


config_app = typer.Typer(help="The config folder: profile, answers, settings, masters.", no_args_is_help=True)
app.add_typer(config_app, name="config")


@config_app.command("check")
def config_check() -> None:
    """Check every config file as jobbot loads it, and list what is still to fill in."""
    from jobbot.facts.readiness import CHECKED_STAGES, missing
    from jobbot.server.config import ConfigDir

    review = ConfigDir(paths.config_dir()).review()
    for error in review.errors:
        typer.secho(f"✗ {error}", fg=typer.colors.RED)
    looks = [*review.warnings, *review.searches]
    for warning in looks:
        typer.secho(f"? {warning}", fg=typer.colors.YELLOW)
    left = [] if review.errors else missing(CHECKED_STAGES)
    for item in left:
        typer.secho(f"○ {item.line()}", fg=typer.colors.YELLOW)
    if review.errors or left:
        raise typer.Exit(1)
    typer.echo("config ok" + (f" ({len(looks)} to look at)" if looks else ""))


schedule_app = typer.Typer(help="Run `jobbot run` every day (launchd on macOS).", no_args_is_help=True)
app.add_typer(schedule_app, name="schedule")


@schedule_app.command("install")
def schedule_install(
    at: Annotated[str, typer.Option(help="Time of day, HH:MM.")] = "08:00",
    stages: Annotated[
        list[str] | None, typer.Argument(help="Stages to run (default: as `jobbot run`).")
    ] = None,
) -> None:
    """Install the daily job (off macOS: print what to run once, a crontab line or a PowerShell command)."""
    import sys

    from jobbot import schedule
    from jobbot.pipeline.runner import UnknownStage, resolve

    try:
        hour, minute = (int(part) for part in at.split(":"))
        names = resolve(stages) if stages else []
    except (ValueError, UnknownStage) as error:
        typer.secho(f"{error}", fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error
    job = schedule.job_for(names, hour, minute, _settings().data.root)
    if sys.platform != "darwin":
        how, line = schedule.by_hand(job)
        typer.echo(f"{how}:")
        typer.echo(line)
        return
    target = schedule.install(job)
    typer.echo(f"installed {target}: every day at {hour:02d}:{minute:02d}, logs in {job.logs}")
    if places := schedule.guarded(job):
        typer.secho(
            f"These are in folders macOS guards: {', '.join(str(p) for p in places)}.\n"
            f"Give Full Disk Access to {job.python}\n"
            "(System Settings → Privacy & Security → Full Disk Access),\n"
            f"then test now with: launchctl kickstart gui/$(id -u)/{schedule.LABEL}",
            fg=typer.colors.YELLOW,
        )


@schedule_app.command("remove")
def schedule_remove() -> None:
    """Remove the daily job."""
    import sys

    from jobbot import schedule

    if sys.platform == "win32":
        typer.echo(f"Run this once in PowerShell:\n{schedule.REMOVE_TASK}")
    elif sys.platform != "darwin":
        typer.echo("Remove the jobbot line with `crontab -e`.")
    else:
        typer.echo("removed" if schedule.remove() else "not installed")


@schedule_app.command("status")
def schedule_status() -> None:
    """Whether the daily job is installed, and how its last run ended."""
    import sys

    from jobbot import schedule

    if sys.platform == "win32":
        typer.echo(f"See the task '{schedule.TASK}' in Task Scheduler: Get-ScheduledTaskInfo {schedule.TASK}")
    elif sys.platform != "darwin":
        typer.echo("See your crontab (crontab -l).")
    else:
        typer.echo(schedule.status())


@app.command("install-skills")
def install_skills(
    target: Annotated[Path, typer.Option(help="Where Claude Code reads skills.")] = Path("~/.claude/skills"),
) -> None:
    """Link jobbot's Claude Code skills (skills/*) into your skills folder.

    Where links cannot be made (Windows without Developer Mode), the skills are copied, and copied again
    on the next run so they follow updates."""
    import shutil

    copied = ".jobbot-copy"  # marks a copy this command made, which it may replace
    source = paths.PROJECT_ROOT / "skills"
    folder = target.expanduser()
    folder.mkdir(parents=True, exist_ok=True)
    for skill in sorted(p for p in source.iterdir() if (p / "SKILL.md").is_file()):
        link = folder / skill.name
        if link.is_symlink() and link.resolve() == skill.resolve():
            typer.echo(f"kept    {link}")
            continue
        if (link / copied).is_file():
            shutil.rmtree(link)
        elif link.exists() or link.is_symlink():
            typer.secho(f"skipped {link}: something else is there", fg=typer.colors.YELLOW)
            continue
        try:
            link.symlink_to(skill.resolve(), target_is_directory=True)
            typer.echo(f"linked  {link} -> {skill}")
        except OSError:  # Windows: links need Developer Mode or an administrator
            shutil.copytree(skill, link)
            (link / copied).write_text(
                "copied by `jobbot install-skills`; run it again after updating jobbot\n"
            )
            typer.echo(f"copied  {link} <- {skill}")


if __name__ == "__main__":
    app()
