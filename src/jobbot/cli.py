"""jobbot command line. Every pipeline command works on the database; nothing passes through files."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Annotated, NoReturn

import typer

from jobbot import paths
from jobbot.db.connect import connect
from jobbot.db.repo import count_by_status
from jobbot.domain.models import Status
from jobbot.settings import ConfigError, Settings, load_settings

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


@app.command()
def discover() -> None:
    """Find new postings on every enabled platform."""
    _todo(3)


@app.command()
def enrich() -> None:
    """Fetch full descriptions and apply links; detect the ATS; mark closed postings."""
    _todo(4)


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
) -> None:
    """Add a posting by hand (email, referral, social media)."""
    _ = url_or_text
    _todo(3)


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
