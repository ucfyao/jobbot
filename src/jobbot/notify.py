"""After a run: a brief of what waits for the person, sent where settings.notify says (design §6.4, §6.7).

The brief is a Markdown file, always written (`notify.brief_path`, by default data/brief.md; point it at
a notes folder such as Obsidian to read it there). Two more channels are optional: a macOS notification,
and any command, which gets the brief on stdin (`curl -d @- ntfy.sh/<topic>`, a mail or chat script), so
a new channel needs no code here. A channel that fails is logged and never fails the run.
"""

from __future__ import annotations

import logging
import shlex
import sqlite3
import subprocess
import sys
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

from jobbot.db import repo
from jobbot.domain.models import Status
from jobbot.domain.stages import title
from jobbot.pipeline.track import FollowUp
from jobbot.settings import Settings

log = logging.getLogger(__name__)

# What waits, and how to act on it from the CLI.
WAITING = (
    ((Status.DRAFTED,), "new", "jobbot review"),
    ((Status.READY,), "applying", "jobbot apply"),
)


def brief_path(settings: Settings) -> Path:
    return (settings.notify.brief_path or settings.data.root / "brief.md").expanduser()


def brief(
    conn: sqlite3.Connection,
    settings: Settings,
    lines: Sequence[str] = (),
    follow_ups: Sequence[FollowUp] = (),
    stopped: str = "",
    now: datetime | None = None,
) -> tuple[str, str]:
    """The brief in Markdown, and a one-line summary of it. What waits is counted `now`."""
    now = now or datetime.now(UTC)
    counts = repo.count_by_status(conn)
    heading = f"{now.astimezone():%Y-%m-%d %H:%M}"
    out = [f"# jobbot — {heading}", ""]
    if lines:
        out += ["## This run", *[f"- {line}" for line in lines], ""]
    if stopped:
        out += [f"**Stopped early:** {stopped}", ""]
    out += ["## Waiting for you"]
    short = []
    for statuses, label, hint in WAITING:
        if count := sum(counts.get(status, 0) for status in statuses):
            out.append(f"- {count} {label} ({hint})")
            short.append(f"{count} {label}")
    if not short:
        out.append("- nothing")
    stuck, unsure = [], []
    for app in repo.list_applications(conn, [Status.READY, Status.SUBMITTED], limit=500):
        last = repo.last_try(conn, app.id) if app.status == Status.READY else None
        if last is not None and last.result == "blocked":
            stuck.append((app, last.reason or "stopped"))
        elif app.status == Status.SUBMITTED and not app.confirmed:
            unsure.append((app, "look for an email from them before you apply again"))
    for heading, apps in (("Could not fill the form", stuck), ("Sent, no confirmation seen", unsure)):
        if apps:
            out += ["", f"## {heading}"]
        for app, why in apps[:50]:
            job = repo.get_job(conn, app.job_id)
            if job:
                link = job.apply_url or job.url
                out.append(f"- {app.id} {job.company} — {job.title}: {why} {link}".rstrip())
    if follow_ups:
        out += ["", "## Follow up (no reply yet)"]
        out += [
            f"- {item.application_id} {item.company} — {item.title}: applied {item.days} days ago"
            for item in follow_ups
        ]
        short.append(f"{len(follow_ups)} to follow up")
    used = repo.calls_by_stage(conn, now.astimezone().date().isoformat())  # the quota's day is local
    if used:
        caps = settings.daily_calls
        out += ["", "## Model calls today"]
        for call, (calls, hit) in sorted(used.items()):
            out.append(
                f"- {title(call)}: {calls}/{caps.get(call, '-')}"
                + (" (subscription limit hit)" if hit else "")
            )
    summary = ", ".join(short) or "nothing waiting"
    if stopped:
        summary = f"stopped early; {summary}"
    return "\n".join(out) + "\n", summary


def report_run(
    conn: sqlite3.Connection,
    settings: Settings,
    lines: Sequence[str],
    follow_ups: Sequence[FollowUp] = (),
    stopped: str = "",
    now: datetime | None = None,
) -> tuple[str, list[str]]:
    """After a run or an apply: write the brief and send it. (summary, channel problems)"""
    text, summary = brief(conn, settings, lines, follow_ups, stopped, now)
    return summary, send(settings, text, summary)


def send(settings: Settings, text: str, summary: str) -> list[str]:
    """Write the brief and send it to the configured channels; return what went wrong, if anything."""
    cfg = settings.notify
    problems: list[str] = []
    path = brief_path(settings)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    except OSError as error:
        problems.append(f"brief {path}: {error}")
    if cfg.macos and sys.platform == "darwin":
        script = f'display notification {_applescript(summary)} with title "jobbot"'
        problems += _run(["osascript", "-e", script], "", "macOS notification")
    if cfg.command:
        # Windows parses its own command lines: POSIX splitting would eat the backslashes of its paths
        command = cfg.command if sys.platform == "win32" else shlex.split(cfg.command)
        problems += _run(command, text, "notify command")
    for problem in problems:
        log.warning(problem)
    return problems


def _applescript(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _run(command: list[str] | str, stdin: str, what: str) -> list[str]:
    try:  # UTF-8 everywhere: Windows would otherwise use its code page and garble the brief
        done = subprocess.run(
            command,
            input=stdin,
            encoding="utf-8",
            errors="replace",
            capture_output=True,
            timeout=60,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        return [f"{what}: {error}"]
    return [f"{what} exited {done.returncode}: {done.stderr.strip()[:200]}"] if done.returncode else []
