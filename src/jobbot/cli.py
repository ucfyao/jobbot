"""jobbot command line. Every pipeline command works on the database; nothing passes through files."""

from __future__ import annotations

import asyncio
import contextlib
import shutil
import sqlite3
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, Literal, NoReturn

import click
import typer

from jobbot import paths
from jobbot.db.connect import connect
from jobbot.db.repo import add_discovered, count_by_status
from jobbot.domain.models import RawJob, Status
from jobbot.settings import ConfigError, Employers, Settings, load_employers, load_settings

if TYPE_CHECKING:
    from jobbot.apply.base import Applier, Filled
    from jobbot.domain.models import Application, Job
    from jobbot.facts.profile import Material
    from jobbot.pipeline.apply import ApplyReport
    from jobbot.pipeline.discover import DiscoverReport
    from jobbot.pipeline.enrich import EnrichReport
    from jobbot.sources.liveness import Liveness

app = typer.Typer(no_args_is_help=True, add_completion=False, help="Personal job-search automation.")

CONFIG_FILES = ("settings", "profile", "answers", "employers", "sites")
TEXT_FILES = ("preferences", "cover_template")


def _settings() -> Settings:
    try:
        return load_settings()
    except ConfigError as error:
        typer.secho(str(error), fg=typer.colors.RED, err=True)
        raise typer.Exit(1) from error


def _todo(step: int) -> NoReturn:
    typer.secho(f"Not implemented yet (build step {step}).", fg=typer.colors.YELLOW, err=True)
    raise typer.Exit(2)


@app.command()
def init(
    config_dir: Annotated[Path | None, typer.Option(help="Where to write config files.")] = None,
) -> None:
    """Create config files from the examples (existing files are kept) and the database."""
    folder = config_dir or paths.config_dir()
    folder.mkdir(parents=True, exist_ok=True)
    for name in CONFIG_FILES:
        target = folder / f"{name}.yaml"
        example = folder / f"{name}.example.yaml"
        if target.exists():
            typer.echo(f"kept    {target}")
        elif example.exists():
            shutil.copyfile(example, target)
            typer.echo(f"created {target}")
        else:
            typer.secho(f"missing example {example}", fg=typer.colors.YELLOW)
    for name in TEXT_FILES:
        target, example = folder / f"{name}.md", folder / f"{name}.example.md"
        if not target.exists() and example.exists():
            shutil.copyfile(example, target)
            typer.echo(f"created {target}")
    masters = folder / "masters"
    if not masters.exists() and (folder / "masters.example").is_dir():
        shutil.copytree(folder / "masters.example", masters)
        typer.echo(f"created {masters}/ (replace the example with your own master CVs)")
    settings = load_settings(folder)
    settings.data.ensure()
    connect(settings.data.db).close()
    typer.echo(f"database {settings.data.db}")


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
    width = max(len(s) for s in Status)
    for item in Status:
        if counts.get(item):
            typer.echo(f"{item:<{width}}  {counts[item]}")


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
    from jobbot.pipeline.discover import company_known
    from jobbot.pipeline.discover import discover as run_discover
    from jobbot.sources.common import Http
    from jobbot.sources.registry import build_sources

    settings, employers = _settings(), _employers()
    settings.data.ensure()
    conn = connect(settings.data.db)

    async def go() -> DiscoverReport:
        async with Http() as http:
            sources, notes = build_sources(
                settings,
                employers,
                http,
                llm=LLM(settings, conn),
                skip_company=lambda company: company_known(conn, company),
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
            f"excluded {item.excluded:>3}  skipped company {item.skipped_company:>3}"
        )
        for error in item.errors:
            typer.secho(f"             ! {error}", fg=typer.colors.RED)
    typer.echo(f"{report.new} new postings")


@app.command()
def enrich(
    limit: Annotated[int, typer.Option(help="At most this many jobs.")] = 100,
    browser: Annotated[
        bool,
        typer.Option(help="Open pages in a browser (as ApplyPilot does); --no-browser uses plain requests."),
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
def score(limit: Annotated[int, typer.Option(help="At most this many jobs.")] = 100) -> None:
    """Score discovered jobs, pick a master CV for each, and gate out weak or suspicious ones."""
    from jobbot.llm.client import LLM
    from jobbot.pipeline.score import score as run_score

    settings = _settings()
    material = _material()
    conn = connect(settings.data.db)
    report = asyncio.run(run_score(conn, LLM(settings, conn), material, settings.gate, limit=limit))
    conn.close()
    typer.echo(f"scored {report.scored}  gated out {report.gated_out}")
    _problems(report.errors, report.stopped)


@app.command()
def draft(
    limit: Annotated[int | None, typer.Option(help="Default: gate.max_drafts_per_run.")] = None,
) -> None:
    """Tailor a CV from the chosen master for every scored job (validated, then checked for fabrication)."""
    from jobbot.llm.client import LLM
    from jobbot.pipeline.draft import draft as run_draft

    settings = _settings()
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
        )
    )
    conn.close()
    typer.echo(f"drafted {report.drafted}  with risk flags {report.flagged}")
    _problems(report.errors, report.stopped)


def _write_covers(settings: Settings, conn: sqlite3.Connection) -> None:
    from jobbot.llm.client import LLM
    from jobbot.pipeline.cover import cover as run_cover

    report = asyncio.run(run_cover(conn, LLM(settings, conn), _material(), settings.draft))
    typer.echo(f"cover letters {report.written}  with risk flags {report.flagged}")
    _problems(report.errors, report.stopped)


@app.command()
def review(
    ready: Annotated[list[int] | None, typer.Option("--ready", help="Application id to mark ready.")] = None,
    skip: Annotated[list[int] | None, typer.Option("--skip", help="Application id to skip.")] = None,
) -> None:
    """List drafted applications; --ready / --skip move them on. Ready ones get a cover letter (v1)."""
    from jobbot.db import repo
    from jobbot.domain.models import Actor
    from jobbot.domain.state import InvalidTransition

    settings = _settings()
    conn = connect(settings.data.db)
    moves = [(app_id, Status.READY) for app_id in ready or []] + [
        (app_id, Status.SKIPPED) for app_id in skip or []
    ]
    for app_id, target in moves:
        try:
            repo.transition(conn, app_id, target, actor=Actor.HUMAN)
            typer.echo(f"{app_id} -> {target}")
        except (InvalidTransition, KeyError) as error:
            typer.secho(f"{app_id}: {error}", fg=typer.colors.RED)
    if any(target == Status.READY for _, target in moves):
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


@app.command("apply")
def apply_cmd(
    dry_run: Annotated[bool, typer.Option("--dry-run/--live", help="Fill forms without sending.")] = True,
    limit: Annotated[int, typer.Option(help="At most this many applications.")] = 20,
) -> None:
    """Fill ready applications; send each only after your confirmation (never in --dry-run)."""
    import httpx

    from jobbot.apply.agent import AgentApplier
    from jobbot.apply.answers import AnswerBook, Answerer
    from jobbot.apply.easy_apply import EasyApplyApplier
    from jobbot.apply.email import EmailApplier
    from jobbot.apply.router import Route, Sites, route
    from jobbot.browser.session import open_session, state_file
    from jobbot.db import repo
    from jobbot.llm.client import LLM
    from jobbot.mcp.plugins.loader import load_plugins
    from jobbot.pipeline.apply import apply as run_apply
    from jobbot.sources.liveness import liveness

    settings = _settings()
    material = _material()
    folder = paths.config_dir()
    book, sites = AnswerBook.load(folder / "answers.yaml"), Sites.load(folder / "sites.yaml")
    conn = connect(settings.data.db)
    llm = LLM(settings, conn)
    answerer = Answerer(material.profile, book, llm)
    plugins = load_plugins(folder / "plugins")
    state = state_file(settings.data.profiles, "linkedin")
    pending = repo.pending(conn, repo.Stage.APPLY, limit)
    jobs = [job for app in pending if (job := repo.get_job(conn, app.job_id))]
    needs_linkedin = any(route(job, sites) == Route.EASY_APPLY for job in jobs)
    if needs_linkedin and not state.exists():
        typer.secho("LinkedIn jobs are waiting: run `jobbot login linkedin` first.", fg=typer.colors.YELLOW)

    async def go() -> ApplyReport:
        async with contextlib.AsyncExitStack() as stack:
            page = (
                await stack.enter_async_context(open_session(state))
                if needs_linkedin and state.exists()
                else None
            )
            client = await stack.enter_async_context(httpx.AsyncClient(follow_redirects=True, timeout=20))

            def appliers(which: Route, job: Job, app: Application) -> Applier | None:
                cover = Path(app.cover_path).with_suffix(".txt") if app.cover_path else None
                letter = cover.read_text(encoding="utf-8") if cover and cover.is_file() else ""
                if which == Route.EMAIL:
                    return EmailApplier(material.profile)
                if which == Route.EASY_APPLY and page is not None:
                    shots = settings.data.traces / str(app.id)
                    return EasyApplyApplier(page, answerer.for_job(job, letter), manual=manual, shots=shots)
                if which == Route.AGENT:
                    return AgentApplier(
                        llm,
                        material.profile,
                        book,
                        plugins=plugins,
                        sites=sites,
                        profile_dir=settings.data.profiles / "agent",
                        traces=settings.data.traces,
                        max_steps=settings.quota.agent_max_steps,
                        cover_text=letter,
                    )
                return None

            async def approve(filled: Filled) -> bool:
                return await asyncio.to_thread(_ask_send, filled)

            async def manual(question: str) -> Literal["continue", "later", "skip"]:
                return await asyncio.to_thread(_ask_manual, question)  # type: ignore[return-value]

            async def check(url: str) -> Liveness:
                return await liveness(url, client)

            return await run_apply(
                conn,
                appliers,
                approve,
                sites=sites,
                check=check,
                submit=settings.submit,
                dry_run=dry_run,
                limit=limit,
            )

    report = asyncio.run(go())
    conn.close()
    for line in report.lines:
        typer.echo(f"  {line}")
    typer.echo(
        f"submitted {report.submitted}  filled {report.filled}  needs you {report.needs_manual}  "
        f"blocked {report.blocked}  skipped {report.skipped}  closed {report.closed}  failed {report.failed}"
        + ("  (dry run: nothing sent)" if dry_run else "")
        + (f"\nstopped early: {report.stopped}" if report.stopped else "")
    )


@app.command()
def run(stages: Annotated[list[str] | None, typer.Argument(help="Stages to run, in order.")] = None) -> None:
    """Run pipeline stages (default: discover enrich score draft)."""
    _ = stages
    _todo(8)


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
    conn.close()
    verb = "added" if created else "already known as"
    typer.echo(f"{verb} job {job.id}: {job.title} at {job.company}")


@app.command()
def login(platform: Annotated[str, typer.Argument(help="linkedin | seek | indeed | gmail")]) -> None:
    """Sign in to a platform by hand in a visible browser and keep the session."""
    from jobbot.browser.login import START_URLS
    from jobbot.browser.login import login as run_login
    from jobbot.browser.session import state_file

    if platform not in START_URLS:
        typer.secho(f"unknown platform {platform!r}; one of {', '.join(START_URLS)}", fg=typer.colors.RED)
        raise typer.Exit(1)
    settings = _settings()
    settings.data.ensure()
    signed_in = asyncio.run(run_login(platform, state_file(settings.data.profiles, platform), say=typer.echo))
    raise typer.Exit(0 if signed_in else 1)


@app.command()
def serve() -> None:
    """Start the local dashboard."""
    _todo(9)


@app.command()
def stats() -> None:
    """Funnel and response rates by platform, ATS and score band."""
    _todo(8)


if __name__ == "__main__":
    app()
