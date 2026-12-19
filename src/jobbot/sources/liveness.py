"""Whether a posting is still open, from one plain request (adapted from AIHawk liveness.py).

As in AIHawk it is asked right before applying (step 6), so a closed job never opens a browser.

AIHawk measured about one posting in six as closed since publication. Each vendor below gives a clear
sign, checked on real closed and open postings:

- Lever: the posting answers 404.
- Ashby: 404 with a page titled "Jobs" (the board's own page); another 404 is not read as closed.
- Greenhouse: redirects to the board with `error=true`; else the public API answers 404 for the job.
- Workable: redirects to `apply.workable.com/oops`.
- BambooHR: the job's JSON (`/careers/<id>/detail`) answers 404 or redirects to the job list.
- Paylocity: redirects to `/Recruiting/Jobs/JobNotFound`.
- Workday: the CXS JSON answers 403 with error code S22.

Only a clear sign counts as closed. Any other vendor, a block, a 429, a timeout or an error is
"unclear", which never stops a job.
"""

from __future__ import annotations

import asyncio
import json
import re
from enum import StrEnum
from urllib.parse import urlsplit

import httpx

from jobbot.domain.ats import detect_ats
from jobbot.domain.models import Ats
from jobbot.sources.common import USER_AGENT


class Liveness(StrEnum):
    OPEN = "open"
    CLOSED = "closed"
    UNCLEAR = "unclear"


OPEN, CLOSED, UNCLEAR = Liveness.OPEN, Liveness.CLOSED, Liveness.UNCLEAR

TIMEOUT = 8.0  # the whole check, both requests
LOOKED_AT = 20_000  # a title, an error code or the first JSON keys are all near the start

# The boards the public API at boards-api.greenhouse.io lists; EU boards have their own API.
GREENHOUSE_BOARDS = ("boards.greenhouse.io", "job-boards.greenhouse.io")
WORKDAY_PATH = re.compile(r"^/(?:[a-z]{2}-[A-Z]{2}/)?([^/]+)/job/(.+)$")
WORKDAY_APPLY = re.compile(r"/(?:apply|applyManually)/?$")


def title_of(text: str) -> str:
    found = re.search(r"<title[^>]*>(.*?)</title>", text, flags=re.DOTALL | re.IGNORECASE)
    return found.group(1).strip() if found else ""


def workday_api(url: str) -> str:
    """https://<tenant>.<wdN>.myworkdayjobs.com/[locale/]<site>/job/<path> -> its CXS JSON address."""
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    if not host.endswith(".myworkdayjobs.com"):
        return ""
    found = WORKDAY_PATH.match(WORKDAY_APPLY.sub("", parts.path))
    if not found:
        return ""
    return f"https://{host}/wday/cxs/{host.split('.')[0]}/{found.group(1)}/job/{found.group(2)}"


def bamboohr_api(url: str) -> str:
    parts = urlsplit(url)
    host = (parts.hostname or "").lower()
    found = re.match(r"^/careers/(\d+)", parts.path)
    if not found or host == "www.bamboohr.com" or not host.endswith(".bamboohr.com"):
        return ""
    return f"https://{host}/careers/{found.group(1)}/detail"


def greenhouse_api(url: str) -> str:
    parts = urlsplit(url)
    found = re.match(r"^/([^/]+)/jobs/(\d+)", parts.path)
    if not found or (parts.hostname or "").lower() not in GREENHOUSE_BOARDS:
        return ""
    return f"https://boards-api.greenhouse.io/v1/boards/{found.group(1)}/jobs/{found.group(2)}"


def _workday_error(text: str) -> str:
    try:
        body = json.loads(text)
    except ValueError:
        return ""
    return str(body.get("errorCode", "")) if isinstance(body, dict) else ""


def classify(check: str, status: int, final_url: str, text: str = "") -> Liveness:
    """What one answer says. `check` is the vendor, or "greenhouse_api" for Greenhouse's second request."""
    final = final_url.split("#")[0]
    path = urlsplit(final).path.rstrip("/")
    if check == "lever":
        return CLOSED if status == 404 else OPEN if status == 200 else UNCLEAR
    if check == "ashby":
        if status == 404:
            return CLOSED if title_of(text) == "Jobs" else UNCLEAR
        return OPEN if status == 200 else UNCLEAR
    if check == "greenhouse":
        if "error=true" in final:
            return CLOSED
        # a page still holding its template placeholder was not drawn for a real job: ask the API
        return OPEN if status == 200 and "page_title" not in text else UNCLEAR
    if check == "greenhouse_api":
        return CLOSED if status == 404 else OPEN if status == 200 else UNCLEAR
    if check == "workable":
        if urlsplit(final).hostname == "apply.workable.com" and path == "/oops":
            return CLOSED
        return OPEN if status == 200 else UNCLEAR
    if check == "bamboohr":
        if status == 404 or urlsplit(final).hostname == "www.bamboohr.com" or path == "/careers":
            return CLOSED
        return OPEN if status == 200 and '"jobOpening"' in text else UNCLEAR
    if check == "paylocity":
        if "/recruiting/jobs/jobnotfound" in final.lower():
            return CLOSED
        return OPEN if status == 200 else UNCLEAR
    if check == "workday":
        if status == 200 and "jobPostingInfo" in text:
            return OPEN
        return CLOSED if status == 403 and _workday_error(text) == "S22" else UNCLEAR
    return UNCLEAR


_VENDOR = {
    Ats.LEVER: "lever",
    Ats.ASHBY: "ashby",
    Ats.GREENHOUSE: "greenhouse",
    Ats.WORKABLE: "workable",
}


def plan(url: str) -> tuple[str, str] | None:
    """The one request to make: (check, address), or None for a vendor with no sure sign."""
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    ats = detect_ats(url)
    if ats == Ats.WORKDAY:
        return ("workday", api) if (api := workday_api(url)) else None
    if ats == Ats.BAMBOOHR:
        return ("bamboohr", api) if (api := bamboohr_api(url)) else None
    if ats in _VENDOR:
        return _VENDOR[ats], url
    if parts.hostname.lower().endswith("paylocity.com"):
        return "paylocity", url
    return None


async def _ask(client: httpx.AsyncClient, check: str, target: str) -> Liveness:
    answer = await client.get(
        target,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "text/html,application/json;q=0.9,*/*;q=0.5",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    return classify(check, answer.status_code, str(answer.url), answer.text[:LOOKED_AT])


async def _verdict(url: str, client: httpx.AsyncClient) -> Liveness:
    made = plan(url)
    if made is None:
        return UNCLEAR
    check, target = made
    verdict = await _ask(client, check, target)
    if check == "greenhouse" and verdict == UNCLEAR and (api := greenhouse_api(url)):
        verdict = await _ask(client, "greenhouse_api", api)
    return verdict


async def liveness(url: str, client: httpx.AsyncClient) -> Liveness:
    """Never raises: a check that fails is UNCLEAR. The client should follow redirects."""
    try:
        return await asyncio.wait_for(_verdict(url, client), TIMEOUT)
    except Exception:  # an error, a timeout or a wall is not an answer
        return UNCLEAR
