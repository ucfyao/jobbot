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

from jobbot.settings import SearchQuery
from jobbot.sources.base import SourceError

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
_RETRY_STATUS = {429, 500, 502, 503, 504}

Sleep = Callable[[float], Awaitable[None]]


class Http:
    """httpx with retries: 429/5xx, network errors and bot-check pages are retried with backoff.

    `blocked` recognises a page that came back 200 but is a challenge, not the content.
    """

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
        blocked: Callable[[str], bool] | None = None,
    ) -> httpx.Response:
        last = ""
        for attempt in range(self.retries + 1):
            try:
                response = await self.client.request(method, url, params=params, json=json)
            except httpx.HTTPError as error:
                last = f"{type(error).__name__}: {error}"
            else:
                if response.status_code == 200:
                    if blocked is None or not blocked(response.text):
                        return response
                    last = "bot-check page"
                elif response.status_code in _RETRY_STATUS:
                    last = f"HTTP {response.status_code}"
                else:
                    raise SourceError(f"HTTP {response.status_code} from {url}")
            if attempt < self.retries:
                await self.sleep(self.backoff * (attempt + 1) + random.uniform(0, 1))
        raise SourceError(f"{url}: {last} after {self.retries + 1} tries")

    async def get_text(self, url: str, *, params: dict[str, str] | None = None, **kw: Any) -> str:
        return (await self.request("GET", url, params=params, **kw)).text

    async def get_json(self, url: str, *, params: dict[str, str] | None = None) -> Any:
        return (await self.request("GET", url, params=params)).json()

    async def post_json(self, url: str, body: Any) -> Any:
        return (await self.request("POST", url, json=body)).json()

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


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9+#]+", text.lower())


def title_matches(keywords: str, title: str) -> bool:
    """Every keyword appears in the title ("Full Stack Engineer" matches "Senior Full-Stack Engineer")."""
    lowered = title.lower()
    return all(word in lowered for word in _words(keywords))


def location_matches(query: SearchQuery, location: str, *, remote: bool = False) -> bool:
    """In the query's city; or remote, if the query allows it, within the query's country.

    "US - Remote" does not match a Sydney query: a remote job counts only when its location names the
    query's country (the last part of query.location) or says nothing but "Remote".
    """
    parts = [part.strip().lower() for part in query.location.split(",") if part.strip()]
    where = location.lower()
    if not parts or not where.strip():
        return True  # no location asked for, or none shown: scoring decides
    if parts[0] in where:
        return True
    if not (query.remote_ok and (remote or "remote" in where)):
        return False
    return parts[-1] in where or where.strip() == "remote"


def matches(query: SearchQuery, title: str, location: str, *, remote: bool = False) -> bool:
    return title_matches(query.keywords, title) and location_matches(query, location, remote=remote)


def excluded_title(title: str, words: list[str]) -> bool:
    lowered = title.lower()
    return any(re.search(rf"\b{re.escape(word.lower())}\b", lowered) for word in words)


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
