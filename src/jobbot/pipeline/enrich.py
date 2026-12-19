"""enrich: make every discovered job ready to score and route.

For each job not yet enriched:
1. a LinkedIn external-apply job with no link: look for the same job on the company's public board;
2. a short description, or an apply link on an unknown site: read that page (JSON-LD, selectors,
   browser, model) for the description and for a link to a known ATS (redirects included);
3. a job with an apply link: ask the vendor, with one plain request, whether it has closed.

A closed job is moved to `skipped`. A job whose description is still empty stays un-enriched and is
tried again next run; everything else is marked enriched with what was found.
"""

from __future__ import annotations

import logging
import sqlite3
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from jobbot.browser.render import Render
from jobbot.db import repo
from jobbot.domain.ats import detect_ats, initial_ats
from jobbot.domain.models import Actor, Ats, Job, Platform, Status
from jobbot.sources.base import SourceError
from jobbot.sources.board_finder import BoardFinder
from jobbot.sources.common import Http
from jobbot.sources.detail import FULL, read_posting
from jobbot.sources.liveness import Liveness, liveness

if TYPE_CHECKING:
    from jobbot.llm.client import LLM

log = logging.getLogger(__name__)

_VAGUE = (Ats.UNKNOWN, Ats.OTHER)
# Pages a plain request cannot read: LinkedIn's guest page was already read at discovery, Indeed blocks.
_UNREADABLE = (Platform.LINKEDIN, Platform.INDEED, Platform.GLASSDOOR)


@dataclass
class EnrichReport:
    checked: int = 0
    enriched: int = 0
    closed: int = 0
    links_found: int = 0
    retry_later: int = 0
    errors: list[str] = field(default_factory=list)


@dataclass
class Found:
    description: str
    apply_url: str | None
    ats: Ats


class Enricher:
    def __init__(
        self,
        conn: sqlite3.Connection,
        http: Http,
        *,
        finder: BoardFinder | None = None,
        render: Render | None = None,
        llm: LLM | None = None,
    ) -> None:
        self.conn = conn
        self.http = http
        self.finder = finder if finder is not None else BoardFinder(http)
        self.render = render
        self.llm = llm

    async def _from_board(self, job: Job, found: Found) -> None:
        hit = await self.finder.find(job.company, job.title)
        if hit is None:
            return
        found.apply_url, found.ats = hit.apply_url, initial_ats(hit)
        if len(hit.description) > len(found.description):
            found.description = hit.description

    def _page_to_read(self, job: Job, found: Found) -> str | None:
        if found.apply_url and found.ats in _VAGUE:
            return found.apply_url
        if len(found.description) < FULL and job.url and job.platform not in _UNREADABLE:
            return job.url
        return None

    async def _from_page(self, url: str, found: Found) -> None:
        detail = await read_posting(self.http, url, render=self.render, llm=self.llm)
        if len(detail.description) > len(found.description):
            found.description = detail.description
        # A known ATS wins: where the link redirected to, then the apply button on the page.
        candidates = [detail.final_url] if url == found.apply_url else []
        candidates.append(detail.apply_url or "")
        for candidate in candidates:
            if detect_ats(candidate) not in _VAGUE:
                found.apply_url, found.ats = candidate, detect_ats(candidate)
                return
        if not found.apply_url and detail.apply_url:
            found.apply_url, found.ats = detail.apply_url, detect_ats(detail.apply_url)

    async def enrich(self, job: Job, app_id: int, report: EnrichReport) -> None:
        found = Found(job.description, job.apply_url, job.ats)
        had_link = bool(found.apply_url)
        if job.platform == Platform.LINKEDIN and found.ats != Ats.EASY_APPLY and not found.apply_url:
            await self._from_board(job, found)
        if url := self._page_to_read(job, found):
            try:
                await self._from_page(url, found)
            except SourceError as error:
                report.errors.append(f"job {job.id} ({job.company}): {error}")
        if found.apply_url and found.ats == Ats.UNKNOWN:
            found.ats = detect_ats(found.apply_url)
        if found.apply_url and not had_link:
            report.links_found += 1

        closed = False
        if found.apply_url and found.ats != Ats.EASY_APPLY:
            closed = await liveness(found.apply_url, self.http.client) == Liveness.CLOSED

        if not found.description.strip() and not closed:
            report.retry_later += 1
            return
        repo.mark_enriched(
            self.conn,
            job.id,
            description=found.description or None,
            apply_url=found.apply_url,
            ats=found.ats,
            closed=closed,
        )
        if closed:
            repo.transition(self.conn, app_id, Status.SKIPPED, actor=Actor.SYSTEM, note="posting closed")
            report.closed += 1
        else:
            report.enriched += 1


async def enrich(
    conn: sqlite3.Connection,
    http: Http,
    *,
    render: Render | None = None,
    llm: LLM | None = None,
    finder: BoardFinder | None = None,
    limit: int = 100,
) -> EnrichReport:
    report = EnrichReport()
    enricher = Enricher(conn, http, finder=finder, render=render, llm=llm)
    for app in repo.pending(conn, repo.Stage.ENRICH, limit=limit):
        job = repo.get_job(conn, app.job_id)
        if job is None:
            continue
        report.checked += 1
        await enricher.enrich(job, app.id, report)
    return report
