"""LinkedIn through its logged-out guest endpoints (from v1 linkedin_search.py): no session, no browser.

- list:   /jobs-guest/jobs/api/seeMoreJobPostings/search  (filters work, ~10 cards a page, paged by `start=`)
- detail: /jobs-guest/jobs/api/jobPosting/<id>             (title, company, location, full JD, apply mode)

As in v1: 429/5xx are retried; a search page with no cards (the end, or a bot-check page) ends the
query, with a warning when it is the first page (as JobSpy does); a detail request that fails skips
the job, and a detail page with no posting on it keeps the job with its card's data. Companies
already decided on are skipped before their detail request. The guest page says whether a job is Easy
Apply but never shows an external apply link: that is read from the job's page when applying.
"""

from __future__ import annotations

import logging
from collections.abc import Callable
from dataclasses import dataclass

from bs4 import BeautifulSoup, Tag

from jobbot.domain.models import Platform, RawJob
from jobbot.settings import SearchQuery
from jobbot.sources.base import SourceError
from jobbot.sources.common import Http, html_to_text, parse_time

log = logging.getLogger(__name__)

SEARCH_URL = "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search"
POSTING_URL = "https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{job_id}"
MAX_PAGES = 30


def view_url(job_id: str) -> str:
    return f"https://www.linkedin.com/jobs/view/{job_id}/"


def search_params(query: SearchQuery, start: int, max_age_days: int) -> dict[str, str]:
    params = {"keywords": query.keywords, "location": query.location, "start": str(start)}
    if max_age_days > 0:
        params["f_TPR"] = f"r{max_age_days * 86400}"
    return params


@dataclass
class Card:
    id: str
    title: str
    company: str
    location: str
    posted: str


def _text(node: Tag | None) -> str:
    return node.get_text(" ", strip=True) if node else ""


def parse_cards(page: str) -> list[Card]:
    cards: list[Card] = []
    seen: set[str] = set()
    for item in BeautifulSoup(page, "html.parser").find_all("li"):
        holder = item.select_one("[data-entity-urn]")
        urn = str(holder.get("data-entity-urn", "")) if isinstance(holder, Tag) else ""
        job_id = urn.rsplit(":", 1)[-1]
        if not job_id.isdigit() or job_id in seen:
            continue
        seen.add(job_id)
        time_tag = item.find("time")
        cards.append(
            Card(
                id=job_id,
                title=_text(item.select_one(".base-search-card__title")),
                company=_text(item.select_one(".base-search-card__subtitle")),
                location=_text(item.select_one(".job-search-card__location")),
                posted=str(time_tag.get("datetime", "")) if isinstance(time_tag, Tag) else "",
            )
        )
    return cards


def parse_posting(job_id: str, page: str) -> RawJob:
    soup = BeautifulSoup(page, "html.parser")
    description = soup.select_one(".show-more-less-html__markup")
    criteria = {
        _text(item.select_one("h3")): _text(item.select_one("span"))
        for item in soup.select(".description__job-criteria-item")
    }
    return RawJob(
        source="linkedin",
        source_id=job_id,
        platform=Platform.LINKEDIN,
        url=view_url(job_id),
        title=_text(soup.select_one(".top-card-layout__title")),
        company=_text(soup.select_one(".topcard__org-name-link"))
        or _text(soup.select_one(".topcard__flavor")),
        location=_text(soup.select_one(".topcard__flavor--bullet")),
        description=html_to_text(description.decode_contents()) if description else "",
        extra={
            "easy_apply": "public_jobs_apply-link-onsite" in page,
            **{k: v for k, v in criteria.items() if k},
        },
    )


class LinkedInSource:
    name = "linkedin"

    def __init__(
        self,
        http: Http,
        *,
        max_age_days: int = 7,
        skip_company: Callable[[str], bool] | None = None,
        page_gap: tuple[float, float] = (2.0, 4.0),
        detail_gap: tuple[float, float] = (1.0, 2.2),
    ) -> None:
        self.http = http
        self.max_age_days = max_age_days
        self.skip_company = skip_company
        self.page_gap = page_gap
        self.detail_gap = detail_gap
        self.warnings: list[str] = []

    async def posting(self, job_id: str) -> RawJob:
        page = await self.http.get_text(POSTING_URL.format(job_id=job_id))
        return parse_posting(job_id, page)

    async def search(self, query: SearchQuery, *, limit: int) -> list[RawJob]:
        jobs: list[RawJob] = []
        seen: set[str] = set()
        start = 0
        for _ in range(MAX_PAGES):
            if len(jobs) >= limit:
                break
            try:
                page = await self.http.get_text(
                    SEARCH_URL, params=search_params(query, start, self.max_age_days)
                )
            except SourceError:
                if not jobs:
                    raise
                self.warnings.append(f"stopped paging '{query.keywords}' at start={start}")
                break
            cards = parse_cards(page)
            if not cards and start == 0:
                self.warnings.append(f"no jobs on the first page for '{query.keywords}' (blocked?)")
            fresh = [card for card in cards if card.id not in seen]
            seen.update(card.id for card in cards)
            if not fresh:
                break
            for card in fresh:
                if len(jobs) >= limit:
                    break
                # Skipping a known company here saves a detail request, the expensive part.
                if card.company and self.skip_company and self.skip_company(card.company):
                    continue
                try:
                    job = await self.posting(card.id)
                except SourceError as error:
                    self.warnings.append(f"job {card.id}: {error}")
                    continue
                job.title = job.title or card.title
                job.company = job.company or card.company
                job.location = job.location or card.location
                job.posted_at = parse_time(card.posted)
                jobs.append(job)
                await self.http.pause(*self.detail_gap)
            start += len(cards)
            await self.http.pause(*self.page_gap)
        return jobs
