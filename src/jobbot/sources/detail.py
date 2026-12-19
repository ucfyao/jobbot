"""Read one posting page: its description and apply link (ApplyPilot enrichment/detail.py).

The page is opened in a browser, then read in ApplyPilot's three tiers, stopping at the first that works:
1. JSON-LD `JobPosting` (description of 50+ characters; apply link from directApply / applicationContact /
   url, else from the page's apply button);
2. description and apply-button CSS selectors (description of 100+ characters);
3. one model call on the cleaned page.

Without a browser (`jobbot enrich --no-browser`) a plain request loads the page instead.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import TYPE_CHECKING
from urllib.parse import urljoin

from bs4 import BeautifulSoup, Tag
from pydantic import BaseModel

from jobbot.browser.render import Render
from jobbot.llm import prompts
from jobbot.llm.provider import ProviderError
from jobbot.llm.quota import QuotaExceeded
from jobbot.sources.common import Http, html_to_text
from jobbot.sources.smartextract import clean_html

if TYPE_CHECKING:
    from jobbot.llm.client import LLM

# ApplyPilot promotes a listing's description only above this length; shorter means "read the page".
FULL = 200

APPLY_SELECTORS = [
    'a[href*="apply"]',
    'a[data-testid*="apply"]',
    'a[class*="apply"]',
    'a[aria-label*="pply"]',
    'button[data-testid*="apply"]',
    "a#apply_button",
    ".postings-btn-wrapper a",
    "a.ashby-job-posting-apply-button",
    '#grnhse_app a[href*="apply"]',
    'a[data-qa="btn-apply"]',
    'a[class*="btn-apply"]',
    'a[class*="apply-btn"]',
    'a[class*="apply-button"]',
]

DESCRIPTION_SELECTORS = [
    "#job-description",
    "#job_description",
    "#jobDescriptionText",
    ".job-description",
    ".job_description",
    '[class*="job-description"]',
    '[class*="jobDescription"]',
    '[data-testid*="description"]',
    '[data-testid="job-description"]',
    ".posting-page .posting-categories + div",
    "#content .posting-page",
    "#app_body .content",
    "#grnhse_app .content",
    ".ashby-job-posting-description",
    '[class*="posting-description"]',
    '[class*="job-detail"]',
    '[class*="jobDetail"]',
    '[class*="job-content"]',
    '[class*="job-body"]',
    '[role="main"] article',
    "main article",
    'article[class*="job"]',
    ".job-posting-content",
]


@dataclass
class PageDetail:
    description: str = ""
    apply_url: str | None = None
    tier: str = "none"


class ReadDetail(BaseModel):
    description: str
    apply_url: str | None = None


def _find_posting(node: object) -> dict | None:
    if isinstance(node, dict):
        if node.get("@type") == "JobPosting":
            return node
        graph = node.get("@graph")
        for item in graph if isinstance(graph, list) else []:
            if found := _find_posting(item):
                return found
    elif isinstance(node, list):
        for item in node:
            if found := _find_posting(item):
                return found
    return None


def from_json_ld(soup: BeautifulSoup) -> PageDetail | None:
    """Tier 1 (ApplyPilot `extract_from_json_ld`)."""
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            posting = _find_posting(json.loads(script.get_text() or "null"))
        except json.JSONDecodeError:
            continue
        if not posting or not posting.get("description"):
            continue
        description = html_to_text(str(posting["description"]))
        if len(description) < 50:
            continue
        apply_url = posting.get("url") if posting.get("directApply") else None
        contact = posting.get("applicationContact")
        if not apply_url and isinstance(contact, dict):
            apply_url = contact.get("url")
        apply_url = apply_url or posting.get("url")
        return PageDetail(description, str(apply_url) if apply_url else None, "json-ld")
    return None


def apply_link(soup: BeautifulSoup, page_url: str) -> str | None:
    """ApplyPilot `extract_apply_url_deterministic`: known apply selectors, then any short "apply" link."""
    for selector in APPLY_SELECTORS:
        node = soup.select_one(selector)
        if node is None:
            continue
        href = str(node.get("href") or "")
        if href and href != "#":
            return href
        if node.name == "button":
            parent = node.parent
            link = parent.find("a", href=True) if isinstance(parent, Tag) else None
            return str(link["href"]) if isinstance(link, Tag) else page_url
    for link in soup.find_all("a"):
        text = link.get_text(" ", strip=True).lower()
        href = str(link.get("href") or "") if isinstance(link, Tag) else ""
        if "apply" in text and len(text) < 50 and href and href != "#" and "javascript:" not in href:
            return href
    return None


def description_by_selector(soup: BeautifulSoup) -> str:
    """ApplyPilot `extract_description_deterministic`: the first selector holding 100+ characters."""
    for selector in DESCRIPTION_SELECTORS:
        node = soup.select_one(selector)
        if node:
            text = html_to_text(node.decode_contents())
            if len(text) >= 100:
                return text
    return ""


def parse_page(html: str, page_url: str) -> PageDetail:
    """Tiers 1 and 2. Links are made absolute against the page's address."""
    soup = BeautifulSoup(html, "html.parser")

    def absolute(link: str | None) -> str | None:
        return urljoin(page_url, link) if link else None

    if (found := from_json_ld(soup)) is not None:
        found.apply_url = absolute(found.apply_url or apply_link(soup, page_url))
        return found
    link = absolute(apply_link(soup, page_url))
    if description := description_by_selector(soup):
        return PageDetail(description, link, "selectors")
    return PageDetail("", link, "none")


async def read_posting(
    url: str, *, render: Render | None = None, http: Http | None = None, llm: LLM | None = None
) -> PageDetail:
    """The page through the tiers. Raises SourceError when the page cannot be loaded."""
    if render is not None:
        html = await render(url)
    elif http is not None:
        html = await http.get_text(url)
    else:
        raise ValueError("read_posting needs a browser (render) or an Http client")

    found = parse_page(html, url)
    if found.description or llm is None:
        return found

    title_tag = BeautifulSoup(html, "html.parser").title
    title = title_tag.get_text(strip=True) if title_tag else ""
    prompt = prompts.load("enrich_detail")
    try:
        read = await llm.complete(
            "enrich", prompt.render(url=url, title=title, html=clean_html(html)), ReadDetail
        )
    except (ProviderError, QuotaExceeded):
        return found
    link = urljoin(url, read.apply_url) if read.apply_url else found.apply_url
    return PageDetail(read.description.strip(), link, prompt.id if read.description.strip() else "none")
