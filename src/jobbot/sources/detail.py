"""Read one posting page: its description and apply link (tiers from ApplyPilot enrichment/detail.py).

Cheapest first, stopping as soon as a full description is found:
1. a plain request, then JSON-LD `JobPosting`, then common description and apply-button selectors;
2. the same page rendered in a browser (for pages drawn by JavaScript), read the same way;
3. one model call on the cleaned HTML.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING
from urllib.parse import urljoin

from bs4 import BeautifulSoup, Tag
from pydantic import BaseModel

from jobbot.browser.render import Render
from jobbot.domain.ats import detect_ats
from jobbot.domain.models import Ats
from jobbot.llm import prompts
from jobbot.llm.provider import ProviderError
from jobbot.llm.quota import QuotaExceeded
from jobbot.sources.base import SourceError
from jobbot.sources.common import Http, html_to_text
from jobbot.sources.smartextract import clean_html

if TYPE_CHECKING:
    from jobbot.llm.client import LLM

FULL = 200  # characters: shorter than this is a teaser, not a description

APPLY_SELECTORS = [
    "a.ashby-job-posting-apply-button",
    ".postings-btn-wrapper a",
    "#grnhse_app a[href*='apply']",
    "a[data-qa='btn-apply']",
    "a#apply_button",
    "a[data-testid*='apply']",
    "a[aria-label*='pply']",
    "a[class*='apply']",
    "a[href*='apply']",
]

DESCRIPTION_SELECTORS = [
    "#job-description",
    "#job_description",
    "#jobDescriptionText",
    ".job-description",
    ".job_description",
    "[class*='job-description']",
    "[class*='jobDescription']",
    "[data-testid*='description']",
    ".ashby-job-posting-description",
    "[class*='posting-description']",
    "#grnhse_app .content",
    "#app_body .content",
    "[class*='job-detail']",
    "[class*='jobDetail']",
    "[class*='job-content']",
    "[class*='job-body']",
    "[role='main'] article",
    "main article",
    "article[class*='job']",
]


@dataclass
class PageDetail:
    description: str = ""
    apply_url: str | None = None
    final_url: str = ""
    via: str = "none"

    @property
    def full(self) -> bool:
        return len(self.description) >= FULL


class ReadDetail(BaseModel):
    description: str
    apply_url: str | None = None


def _postings(node: object) -> list[dict]:
    if isinstance(node, list):
        return [found for item in node for found in _postings(item)]
    if isinstance(node, dict):
        kind = node.get("@type")
        here = [node] if kind == "JobPosting" or (isinstance(kind, list) and "JobPosting" in kind) else []
        return here + _postings(node.get("@graph", []))
    return []


def _json_ld(soup: BeautifulSoup) -> tuple[str, str | None]:
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.get_text() or "null")
        except json.JSONDecodeError:
            continue
        for posting in _postings(data):
            description = html_to_text(str(posting.get("description") or ""))
            if len(description) < 50:
                continue
            contact = posting.get("applicationContact")
            apply_url = (contact.get("url") if isinstance(contact, dict) else None) or posting.get("url")
            return description, str(apply_url) if apply_url else None
    return "", None


# Links that mention "apply" but are site navigation, not this job's button.
_NAVIGATION = re.compile(r"search|how-to|howto|tips|faq|process|guide|blog|login|sign-?in", re.IGNORECASE)


def _usable(href: str) -> bool:
    return bool(href) and href != "#" and not href.startswith("javascript:") and not _NAVIGATION.search(href)


def _apply_link(soup: BeautifulSoup) -> str | None:
    """A link to a known ATS anywhere on the page first, then apply buttons, then any short "apply" link."""
    hrefs = [str(link.get("href") or "") for link in soup.find_all("a", href=True) if isinstance(link, Tag)]
    for href in hrefs:
        if detect_ats(href) not in (Ats.UNKNOWN, Ats.OTHER, Ats.INDEED, Ats.SEEK) and _usable(href):
            return href
    for selector in APPLY_SELECTORS:
        for link in soup.select(selector):
            href = str(link.get("href") or "")
            if _usable(href):
                return href
    for link in soup.find_all("a", href=True):
        text = link.get_text(" ", strip=True).lower()
        href = str(link.get("href") or "") if isinstance(link, Tag) else ""
        if "apply" in text and len(text) < 50 and _usable(href):
            return href
    return None


def _description(soup: BeautifulSoup) -> str:
    for selector in DESCRIPTION_SELECTORS:
        node = soup.select_one(selector)
        if node:
            text = html_to_text(node.decode_contents())
            if len(text) >= 100:
                return text
    return ""


def parse_page(html: str, final_url: str, via: str) -> PageDetail:
    """JSON-LD first, then selectors; the apply link is made absolute against the page's address."""
    soup = BeautifulSoup(html, "html.parser")
    description, apply_url = _json_ld(soup)
    tier = f"{via}+json-ld"
    if not description:
        description, tier = _description(soup), f"{via}+selectors"
    link = apply_url or _apply_link(soup)
    return PageDetail(
        description=description,
        apply_url=urljoin(final_url, link) if link else None,
        final_url=final_url,
        via=tier if description else "none",
    )


async def read_posting(
    http: Http, url: str, *, render: Render | None = None, llm: LLM | None = None
) -> PageDetail:
    """The best reading of the page the tiers can get. Raises SourceError only if the page cannot be
    loaded at all (no plain request and no render)."""
    best = PageDetail(final_url=url)
    html = ""
    try:
        response = await http.request("GET", url)
        html = response.text
        best = parse_page(html, str(response.url), "http")
    except SourceError as error:
        if render is None:
            raise
        best.via = f"http failed: {error}"
    if best.full:
        return best

    if render is not None:
        try:
            html = await render(url)
        except SourceError:
            if not html:
                raise
        else:
            rendered = parse_page(html, best.final_url or url, "browser")
            rendered.apply_url = rendered.apply_url or best.apply_url
            if rendered.full:
                return rendered
            best = rendered if len(rendered.description) > len(best.description) else best

    if llm is not None and html:
        title_tag = BeautifulSoup(html, "html.parser").title
        title = title_tag.get_text(strip=True) if title_tag else ""
        prompt = prompts.load("enrich_detail")
        try:
            read = await llm.complete(
                "enrich",
                prompt.render(url=url, title=title, html=clean_html(html)),
                ReadDetail,
            )
        except (ProviderError, QuotaExceeded):
            return best
        link = urljoin(best.final_url or url, read.apply_url) if read.apply_url else best.apply_url
        if len(read.description) > len(best.description):
            return PageDetail(read.description.strip(), link, best.final_url or url, prompt.id)
        best.apply_url = best.apply_url or link
    return best
