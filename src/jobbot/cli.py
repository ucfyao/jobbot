"""jobbot command line. Every pipeline command works on the database; nothing passes through files."""

from __future__ import annotations

import asyncio
import shutil
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, NoReturn

import typer

from jobbot import paths
from jobbot.db.connect import connect
from jobbot.db.repo import add_discovered, count_by_status
from jobbot.domain.models import RawJob, Status
from jobbot.settings import ConfigError, Employers, Settings, load_employers, load_settings

if TYPE_CHECKING:
    from jobbot.pipeline.discover import DiscoverReport
    from jobbot.pipeline.enrich import EnrichReport

app = typer.Typer(no_args_is_help=True, add_completion=False, help="Personal job-search automation.")

CONFIG_FILES = ("settings", "facts", "answers", "employers", "sites")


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
    """Create config/*.yaml from the examples (existing files are kept) and the database."""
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


@app.command()
def score() -> None:
    """Score discovered jobs and gate out weak or suspicious ones."""
    _todo(5)


@app.command()
def draft() -> None:
    """Tailor a CV from your facts for every scored job."""
    _todo(5)


@app.command()
def review() -> None:
    """List drafted applications and mark them ready or skipped."""
    _todo(5)


@app.command("apply")
def apply_cmd(
    dry_run: Annotated[bool, typer.Option("--dry-run/--live", help="Fill forms without sending.")] = True,
) -> None:
    """Fill ready applications; send each only after your confirmation."""
    _ = dry_run
    _todo(6)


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
    _ = platform
    _todo(6)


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
