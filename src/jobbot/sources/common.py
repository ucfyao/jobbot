"""What every source shares: a polite HTTP client, HTML to text, and query matching."""

from __future__ import annotations

import asyncio
import html
import random
import re
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

import httpx
from markdownify import markdownify

from jobbot.settings import LocationFilters, SearchSettings
from jobbot.sources.base import SourceError

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_RETRY_STATUS = {429, 500, 502, 503, 504}

Sleep = Callable[[float], Awaitable[None]]


class Http:
    """httpx with retries: 429/5xx and network errors are retried with backoff (as v1 and ApplyPilot do)."""

    def __init__(
        self,
        client: httpx.AsyncClient | None = None,
        *,
        retries: int = 3,
        backoff: float = 4.0,
        sleep: Sleep = asyncio.sleep,
    ) -> None:
        self.client = client or httpx.AsyncClient(
            headers={"User-Agent": USER_AGENT, "Accept-Language": "en-AU,en;q=0.9"},
            timeout=30,
            follow_redirects=True,
        )
        self.retries = retries
        self.backoff = backoff
        self.sleep = sleep

    async def __aenter__(self) -> Http:
        return self

    async def __aexit__(self, *_: object) -> None:
        await self.client.aclose()

    async def request(
        self,
        method: str,
        url: str,
        *,
        params: dict[str, str] | None = None,
        json: Any = None,
    ) -> httpx.Response:
        last = ""
        for attempt in range(self.retries + 1):
            try:
                response = await self.client.request(method, url, params=params, json=json)
            except httpx.HTTPError as error:
                last = f"{type(error).__name__}: {error}"
            else:
                if response.status_code == 200:
                    return response
                if response.status_code in _RETRY_STATUS:
                    last = f"HTTP {response.status_code}"
                else:
                    raise SourceError(f"HTTP {response.status_code} from {url}")
            if attempt < self.retries:
                await self.sleep(self.backoff * (attempt + 1) + random.uniform(0, 1))
        raise SourceError(f"{url}: {last} after {self.retries + 1} tries")

    async def get_text(self, url: str, *, params: dict[str, str] | None = None) -> str:
        return (await self.request("GET", url, params=params)).text

    async def get_json(self, url: str, *, params: dict[str, str] | None = None) -> Any:
        return await self._json("GET", url, params=params)

    async def post_json(self, url: str, body: Any) -> Any:
        return await self._json("POST", url, json=body)

    async def _json(self, method: str, url: str, **kwargs: Any) -> Any:
        """A 200 that is not JSON (a rate-limit or maintenance page) is retried like a 429."""
        kind = ""
        for attempt in range(self.retries + 1):
            response = await self.request(method, url, **kwargs)
            try:
                return response.json()
            except ValueError:
                kind = response.headers.get("content-type", "no content type")
            if attempt < self.retries:
                await self.sleep(self.backoff * (attempt + 1) + random.uniform(0, 1))
        raise SourceError(f"{url}: not JSON ({kind}) after {self.retries + 1} tries")

    async def pause(self, low: float, high: float) -> None:
        """A random gap between requests to the same site."""
        await self.sleep(random.uniform(low, high))


def html_to_text(fragment: str | None) -> str:
    """Job description HTML to readable markdown-ish text."""
    if not fragment:
        return ""
    text = markdownify(fragment, heading_style="ATX", bullets="-", strip=["img", "a"])
    text = "\n".join(line.rstrip() for line in text.splitlines())
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def unescape_html(fragment: str | None) -> str:
    """Some APIs (Greenhouse) send HTML escaped as text."""
    return html.unescape(fragment or "")


def whole_words(words: list[str]) -> re.Pattern[str]:
    """AIHawk database `_whole_words`: any of the words, whole, in any case. No \\b, so `c++` keeps its
    symbols and `java` does not match `javascript`."""
    alternatives = "|".join(re.escape(word) for word in words)
    return re.compile(r"(?<![^\W_])(?:" + alternatives + r")(?![^\W_])", re.IGNORECASE)


def title_matches(title: str, wordings: list[str]) -> bool:
    """AIHawk's title rule: the title holds one of the wordings as whole words (no wordings: everything)."""
    wordings = [wording for wording in wordings if wording.strip()]
    return not wordings or whole_words(wordings).search(title) is not None


_REMOTE = ("remote", "anywhere", "work from home", "wfh", "distributed")


def location_ok(location: str | None, filters: LocationFilters) -> bool:
    """ApplyPilot discovery `_location_ok`: empty or remote passes; then reject patterns; then accept.

    One difference: with no accept patterns configured every location passes (ApplyPilot rejects all).
    """
    if not location:
        return True
    where = location.lower()
    if any(word in where for word in _REMOTE):
        return True
    if any(pattern.lower() in where for pattern in filters.reject_patterns):
        return False
    if not filters.accept_patterns:
        return True
    return any(pattern.lower() in where for pattern in filters.accept_patterns)


def exclusion_reason(title: str, company: str, description: str, search: SearchSettings) -> str | None:
    """ApplyPilot config `job_exclusion_reason`: the first configured term found, as a substring."""
    for term in search.exclude_titles:
        if term.casefold() in title.casefold():
            return f"excluded title: {term}"
    for term in search.exclude_companies:
        if term.casefold() in company.casefold():
            return f"excluded company: {term}"
    for term in search.exclude_description_terms:
        if term.casefold() in description.casefold():
            return f"excluded requirement: {term}"
    return None


def parse_time(value: object) -> datetime | None:
    """ISO strings, date-only strings and epoch milliseconds; None when absent or unreadable."""
    if value is None or value == "":
        return None
    if isinstance(value, int | float):
        return datetime.fromtimestamp(value / 1000, tz=UTC)
    try:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)
