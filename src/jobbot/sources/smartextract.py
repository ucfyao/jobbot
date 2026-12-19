"""Any careers page (employers.yaml career_pages), from ApplyPilot discovery/smartextract.py.

The page is rendered in a browser, then read two ways, cheapest first:
1. JSON-LD `JobPosting` entries, which many career sites embed for search engines (no model call);
2. otherwise the cleaned HTML goes to the model once, which lists the postings it sees.

Only title, link and location are taken here; enrich fetches each posting's full description.
ApplyPilot's API-interception and CSS-selector strategies are left out: these two cover most pages.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Awaitable, Callable, Iterator
from typing import TYPE_CHECKING, Any
from urllib.parse import urljoin

from bs4 import BeautifulSoup, Tag
from pydantic import BaseModel

from jobbot.domain.models import Platform, RawJob
from jobbot.llm import prompts
from jobbot.llm.provider import ProviderError
from jobbot.llm.quota import QuotaExceeded
from jobbot.settings import CareerPage, SearchQuery
from jobbot.sources.base import SourceError
from jobbot.sources.common import html_to_text, matches, parse_time

if TYPE_CHECKING:
    from jobbot.llm.client import LLM

Render = Callable[[str], Awaitable[str]]

_KEEP_ATTRS = {"href", "id", "role", "aria-label", "data-id", "data-testid"}
_DROP_TAGS = ["script", "style", "svg", "noscript", "iframe", "link", "meta", "head", "footer", "nav", "form"]
MAX_HTML = 60_000


class ListedJob(BaseModel):
    title: str
    url: str | None = None
    location: str = ""


class ListedJobs(BaseModel):
    jobs: list[ListedJob]


async def render_page(url: str) -> str:
    """The page's HTML after scripts ran (most career pages load postings with JavaScript)."""
    from patchright.async_api import async_playwright

    async with async_playwright() as driver:
        browser = await driver.chromium.launch(headless=True)
        try:
            page = await browser.new_page()
            await page.goto(url, wait_until="networkidle", timeout=45_000)
            return await page.content()
        except Exception as error:  # playwright raises its own error types for timeouts and crashes
            raise SourceError(f"could not load {url}: {error}") from error
        finally:
            await browser.close()


def _walk(node: Any) -> Iterator[dict]:
    if isinstance(node, list):
        for item in node:
            yield from _walk(item)
    elif isinstance(node, dict):
        kind = node.get("@type")
        if kind == "JobPosting" or (isinstance(kind, list) and "JobPosting" in kind):
            yield node
        for key in ("@graph", "itemListElement", "item"):
            if key in node:
                yield from _walk(node[key])


def _place(posting: dict) -> str:
    places = posting.get("jobLocation") or []
    parts: list[str] = []
    for place in places if isinstance(places, list) else [places]:
        address = place.get("address", {}) if isinstance(place, dict) else {}
        if isinstance(address, str):
            parts.append(address)
        elif isinstance(address, dict):
            parts.append(
                ", ".join(
                    str(address[k])
                    for k in ("addressLocality", "addressRegion", "addressCountry")
                    if isinstance(address.get(k), str)
                )
            )
    if posting.get("jobLocationType") == "TELECOMMUTE":
        parts.append("Remote")
    return " / ".join(part for part in parts if part)


def json_ld_jobs(page: CareerPage, html: str) -> list[RawJob]:
    jobs: list[RawJob] = []
    for script in BeautifulSoup(html, "html.parser").find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.get_text() or "null")
        except json.JSONDecodeError:
            continue
        for posting in _walk(data):
            title = str(posting.get("title") or "").strip()
            if not title:
                continue
            url = urljoin(page.url, str(posting.get("url") or page.url))
            org = posting.get("hiringOrganization")
            jobs.append(
                RawJob(
                    source="smartextract",
                    source_id=hashlib.sha1(f"{url}|{title}".encode()).hexdigest()[:16],
                    platform=Platform.COMPANY_SITE,
                    url=url,
                    apply_url=url,
                    title=title,
                    company=page.name or (org.get("name", "") if isinstance(org, dict) else ""),
                    location=_place(posting),
                    description=html_to_text(str(posting.get("description") or "")),
                    posted_at=parse_time(posting.get("datePosted")),
                    work_mode="remote" if posting.get("jobLocationType") == "TELECOMMUTE" else None,
                    extra={"via": "json-ld"},
                )
            )
    return jobs


def clean_html(html: str, limit: int = MAX_HTML) -> str:
    """Strip a page to the structure that shows postings, so it fits one model call."""
    soup = BeautifulSoup(html, "html.parser")
    main = soup.find("main") or soup.select_one('[role="main"]')
    if isinstance(main, Tag) and len(str(main)) > 1000:
        soup = BeautifulSoup(str(main), "html.parser")
    for tag in soup.find_all(_DROP_TAGS):
        tag.decompose()
    for tag in soup.find_all(True):
        tag.attrs = {k: v for k, v in tag.attrs.items() if k in _KEEP_ATTRS}
    for tag in soup.find_all(True):
        if not tag.get_text(strip=True) and not tag.find("a"):
            tag.decompose()
    text = re.sub(r"\n\s*\n+", "\n", str(soup))
    return text[:limit] + ("\n<!-- truncated -->" if len(text) > limit else "")


class SmartExtractSource:
    name = "smartextract"

    def __init__(self, pages: list[CareerPage], llm: LLM | None, *, render: Render = render_page) -> None:
        self.pages = pages
        self.llm = llm
        self.render = render
        self.warnings: list[str] = []
        self._read: dict[str, list[RawJob]] = {}

    async def _with_model(self, page: CareerPage, html: str) -> list[RawJob]:
        if self.llm is None:
            self.warnings.append(f"{page.name}: no JSON-LD postings and no model to read the page")
            return []
        prompt = prompts.load("smartextract")
        listed = await self.llm.complete(
            "discover", prompt.render(company=page.name, url=page.url, html=clean_html(html)), ListedJobs
        )
        return [
            RawJob(
                source="smartextract",
                source_id=hashlib.sha1(f"{page.url}|{job.url}|{job.title}".encode()).hexdigest()[:16],
                platform=Platform.COMPANY_SITE,
                url=urljoin(page.url, job.url or page.url),
                apply_url=urljoin(page.url, job.url) if job.url else None,
                title=job.title.strip(),
                company=page.name,
                location=job.location,
                extra={"via": prompt.id},
            )
            for job in listed.jobs
            if job.title.strip()
        ]

    async def _page(self, page: CareerPage) -> list[RawJob]:
        if page.url not in self._read:
            jobs: list[RawJob] = []
            try:
                html = await self.render(page.url)
                jobs = json_ld_jobs(page, html) or await self._with_model(page, html)
            except (SourceError, ProviderError, QuotaExceeded) as error:
                self.warnings.append(f"{page.name}: {error}")
            self._read[page.url] = jobs
        return self._read[page.url]

    async def search(self, query: SearchQuery, *, limit: int) -> list[RawJob]:
        found: list[RawJob] = []
        for page in self.pages:
            found += [job for job in await self._page(page) if matches(query, job.title, job.location)]
        return found[:limit]
