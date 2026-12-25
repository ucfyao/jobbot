"""enrich: give every discovered job its full description and, where the page shows one, an apply link.

Only jobs whose listing came without a full
description (FULL characters) have their page read; the others are done as they are. The ATS is
identified from the apply link. Jobs with no apply link are applied to from their own page (a LinkedIn
job's page leads to Easy Apply or to the employer's site), and whether a posting has closed is asked
right before applying, not here.

A page that cannot be read is reported and the job is marked enriched anyway, so it is not retried every
run; scoring skips jobs that have no description.
"""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Collection
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from jobbot.browser.render import Render
from jobbot.db import repo
from jobbot.domain.ats import detect_ats
from jobbot.domain.models import Ats, Job, Platform
from jobbot.domain.stages import Stage
from jobbot.pipeline import progress
from jobbot.sources.base import SourceError
from jobbot.sources.common import Http
from jobbot.sources.detail import FULL, read_posting

if TYPE_CHECKING:
    from jobbot.llm.client import LLM

log = logging.getLogger(__name__)

# Pages that show a sign-in wall instead of the job.
# LinkedIn's guest page was already read at discovery; opened again it is a wall.
SKIP_DETAIL = (Platform.GLASSDOOR, Platform.LINKEDIN)


@dataclass
class EnrichReport:
    checked: int = 0
    enriched: int = 0
    pages_read: int = 0
    no_description: int = 0
    waiting: int = 0  # left for the next run (only with a limit)
    errors: list[str] = field(default_factory=list)


def needs_page(job: Job) -> bool:
    return len(job.description) <= FULL and bool(job.url) and job.platform not in SKIP_DETAIL


async def enrich_job(
    conn: sqlite3.Connection,
    job: Job,
    report: EnrichReport,
    *,
    render: Render | None,
    http: Http,
    llm: LLM | None,
) -> None:
    description, apply_url = job.description, job.apply_url
    if needs_page(job):
        try:
            detail = await read_posting(job.url, render=render, http=http, llm=llm)
        except SourceError as error:
            report.errors.append(f"job {job.id} ({job.company}): {error}")
        else:
            report.pages_read += 1
            if len(detail.description) > len(description):
                description = detail.description
            apply_url = apply_url or detail.apply_url
    ats = detect_ats(apply_url) if job.ats == Ats.UNKNOWN and apply_url else job.ats
    if not description.strip():
        report.no_description += 1
    repo.mark_enriched(conn, job.id, description=description or None, apply_url=apply_url, ats=ats)
    report.enriched += 1


async def enrich(
    conn: sqlite3.Connection,
    http: Http,
    *,
    render: Render | None = None,
    llm: LLM | None = None,
    limit: int | None = None,
    only: Collection[int] | None = None,
) -> EnrichReport:
    report = EnrichReport()
    apps = repo.pending(conn, Stage.READ_POSTINGS, limit=limit, only=only)
    progress.expect(Stage.READ_POSTINGS, len(apps))
    for app in apps:
        job = repo.get_job(conn, app.job_id)
        if job is None:
            continue
        report.checked += 1
        label = progress.job_label(job.company, job.title)
        progress.item(Stage.READ_POSTINGS, "busy", "reading the posting", application_id=app.id, label=label)
        errors, empty = len(report.errors), report.no_description
        await enrich_job(conn, job, report, render=render, http=http, llm=llm)
        if len(report.errors) > errors:  # "job 7 (Acme): <why>": the page could not be read
            why = report.errors[-1].split("): ", 1)[-1]
            progress.item(
                Stage.READ_POSTINGS, "warn", f"page not read: {why}", application_id=app.id, label=label
            )
        elif report.no_description > empty:
            text = "no description: paste it on the job to score it"
            progress.item(Stage.READ_POSTINGS, "warn", text, application_id=app.id, label=label)
        else:
            progress.item(Stage.READ_POSTINGS, "ok", "read", application_id=app.id, label=label)
    report.waiting = repo.count_pending(conn, Stage.READ_POSTINGS)
    return report
