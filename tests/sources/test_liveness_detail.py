from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import httpx
import pytest

from jobbot.sources.detail import parse_page, read_posting
from jobbot.sources.liveness import CLOSED, OPEN, UNCLEAR, classify, liveness, plan, workday_api
from tests.sources.conftest import mock_http
from tests.sources.test_jobspy_smartextract import make_llm

# ── liveness ────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("check", "status", "final", "text", "verdict"),
    [
        ("lever", 404, "https://jobs.lever.co/a/b", "", CLOSED),
        ("lever", 200, "https://jobs.lever.co/a/b", "", OPEN),
        ("lever", 429, "https://jobs.lever.co/a/b", "", UNCLEAR),
        ("ashby", 404, "https://jobs.ashbyhq.com/a/b", "<title>Jobs</title>", CLOSED),
        ("ashby", 404, "https://jobs.ashbyhq.com/a/b", "<title>Error</title>", UNCLEAR),
        ("greenhouse", 200, "https://job-boards.greenhouse.io/a?error=true", "", CLOSED),
        ("greenhouse", 200, "https://job-boards.greenhouse.io/a/jobs/1", "page_title", UNCLEAR),
        ("greenhouse_api", 404, "https://boards-api.greenhouse.io/v1/boards/a/jobs/1", "", CLOSED),
        ("workable", 200, "https://apply.workable.com/oops", "", CLOSED),
        ("workday", 403, "x", '{"errorCode": "S22"}', CLOSED),
        ("workday", 403, "x", '{"errorCode": "S1"}', UNCLEAR),
        ("workday", 200, "x", '{"jobPostingInfo": {}}', OPEN),
        ("bamboohr", 200, "https://acme.bamboohr.com/careers", "", CLOSED),
        ("paylocity", 200, "https://recruiting.paylocity.com/Recruiting/Jobs/JobNotFound", "", CLOSED),
    ],
)
def test_classify(check: str, status: int, final: str, text: str, verdict: str) -> None:
    assert classify(check, status, final, text) == verdict


def test_plan() -> None:
    assert plan("https://jobs.lever.co/a/b") == ("lever", "https://jobs.lever.co/a/b")
    assert plan("https://acme.example/careers/1") is None
    assert plan("mailto:jobs@acme.com") is None
    assert workday_api("https://reagroup.wd3.myworkdayjobs.com/en-US/reacareers/job/Sydney/X_R1/apply") == (
        "https://reagroup.wd3.myworkdayjobs.com/wday/cxs/reagroup/reacareers/job/Sydney/X_R1"
    )


async def test_greenhouse_asks_the_api_when_the_page_is_unclear() -> None:
    def site(request: httpx.Request) -> httpx.Response:
        if request.url.host == "boards-api.greenhouse.io":
            return httpx.Response(404)
        return httpx.Response(200, text="<title>page_title</title>")

    client = httpx.AsyncClient(transport=httpx.MockTransport(site))
    assert await liveness("https://job-boards.greenhouse.io/acme/jobs/123", client) == CLOSED


async def test_errors_are_unclear() -> None:
    def site(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down")

    client = httpx.AsyncClient(transport=httpx.MockTransport(site))
    assert await liveness("https://jobs.lever.co/a/b", client) == UNCLEAR


# ── reading a posting page (tiers) ──────────────────────────────────────────

LONG = "<p>" + "We build reliable payment systems in Python and Go. " * 8 + "</p>"
URL = "https://acme.example/jobs/7"

JSON_LD_PAGE = f"""<html><head><title>Engineer</title><script type="application/ld+json">
{json.dumps({"@type": "JobPosting", "title": "Engineer", "description": LONG, "url": "/jobs/7"})}
</script></head><body></body></html>"""

SELECTOR_PAGE = f"""<html><body><div id="job-description">{LONG}</div>
<a class="btn" href="https://job-boards.greenhouse.io/acme/jobs/55/apply">Apply now</a></body></html>"""

BUTTON_PAGE = f"""<html><body><div class="job-description">{LONG}</div>
<div><button data-testid="apply-button">Apply</button></div></body></html>"""

SHELL = "<html><head><title>Careers</title></head><body><div id='root'></div></body></html>"


def test_json_ld_tier() -> None:
    detail = parse_page(JSON_LD_PAGE, URL)
    assert detail.tier == "json-ld" and "payment systems" in detail.description
    assert detail.apply_url == URL  # the posting's url, made absolute


def test_selector_tier() -> None:
    detail = parse_page(SELECTOR_PAGE, URL)
    assert detail.tier == "selectors"
    assert detail.apply_url == "https://job-boards.greenhouse.io/acme/jobs/55/apply"


def test_apply_button_without_a_link_points_at_the_page() -> None:
    assert parse_page(BUTTON_PAGE, URL).apply_url == URL


def test_empty_shell() -> None:
    detail = parse_page(SHELL, URL)
    assert detail.description == "" and detail.apply_url is None and detail.tier == "none"


async def test_pages_are_opened_in_the_browser() -> None:
    opened: list[str] = []

    async def render(url: str) -> str:
        opened.append(url)
        return SELECTOR_PAGE

    detail = await read_posting(URL, render=render, http=mock_http(lambda _: httpx.Response(500)))
    assert opened == [URL] and detail.tier == "selectors"


async def test_plain_request_without_a_browser() -> None:
    detail = await read_posting(URL, http=mock_http(lambda _: httpx.Response(200, text=JSON_LD_PAGE)))
    assert detail.tier == "json-ld"


async def test_model_is_the_last_tier(conn: sqlite3.Connection, tmp_path: Path) -> None:
    reply = {"description": "Full JD read by the model. " * 10, "apply_url": "/apply/7"}
    llm, claude = make_llm(conn, tmp_path, [reply])
    detail = await read_posting(URL, http=mock_http(lambda _: httpx.Response(200, text=SHELL)), llm=llm)
    assert detail.tier == "enrich_detail@1"
    assert detail.apply_url == "https://acme.example/apply/7"
    assert len(claude.calls) == 1 and "Careers" in claude.calls[0].prompt


async def test_model_is_not_called_when_selectors_work(conn: sqlite3.Connection, tmp_path: Path) -> None:
    llm, claude = make_llm(conn, tmp_path, [])
    await read_posting(URL, http=mock_http(lambda _: httpx.Response(200, text=SELECTOR_PAGE)), llm=llm)
    assert claude.calls == []


async def test_unloadable_page_raises() -> None:
    from jobbot.sources.base import SourceError

    with pytest.raises(SourceError):
        await read_posting(URL, http=mock_http(lambda _: httpx.Response(404)))
