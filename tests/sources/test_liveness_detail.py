from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import httpx
import pytest

from jobbot.sources.board_finder import BoardFinder, slug_guesses
from jobbot.sources.detail import parse_page, read_posting
from jobbot.sources.liveness import CLOSED, OPEN, UNCLEAR, classify, liveness, plan, workday_api
from tests.sources.conftest import fixture, mock_http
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


# ── reading a posting page ──────────────────────────────────────────────────

LONG = "<p>" + "We build reliable payment systems in Python and Go. " * 8 + "</p>"

JSON_LD_PAGE = f"""<html><head><title>Engineer</title><script type="application/ld+json">
{json.dumps({"@type": "JobPosting", "title": "Engineer", "description": LONG, "url": "/jobs/7"})}
</script></head><body><a href="/careers/search-and-apply">Search and apply</a></body></html>"""

SELECTOR_PAGE = f"""<html><body><nav><a href="/how-to-apply">How to apply</a></nav>
<div id="job-description">{LONG}</div>
<a class="btn" href="https://job-boards.greenhouse.io/acme/jobs/55">Apply now</a></body></html>"""

SHELL = "<html><head><title>Careers</title></head><body><div id='root'></div></body></html>"


def test_json_ld_page() -> None:
    detail = parse_page(JSON_LD_PAGE, "https://acme.example/jobs/7", "http")
    assert detail.full and detail.via == "http+json-ld"
    assert detail.apply_url == "https://acme.example/jobs/7"


def test_selector_page_prefers_the_ats_link_over_navigation() -> None:
    detail = parse_page(SELECTOR_PAGE, "https://acme.example/jobs/7", "http")
    assert detail.full and detail.via == "http+selectors"
    assert detail.apply_url == "https://job-boards.greenhouse.io/acme/jobs/55"


def test_script_drawn_shell_has_nothing() -> None:
    detail = parse_page(SHELL, "https://acme.example/jobs/7", "http")
    assert not detail.full and detail.apply_url is None and detail.via == "none"


async def test_browser_is_used_only_when_the_plain_page_is_empty() -> None:
    rendered: list[str] = []

    async def render(url: str) -> str:
        rendered.append(url)
        return SELECTOR_PAGE

    full = mock_http(lambda _: httpx.Response(200, text=JSON_LD_PAGE))
    assert (await read_posting(full, "https://acme.example/jobs/7", render=render)).via == "http+json-ld"
    assert rendered == []
    shell = mock_http(lambda _: httpx.Response(200, text=SHELL))
    detail = await read_posting(shell, "https://acme.example/jobs/7", render=render)
    assert detail.via == "browser+selectors" and rendered == ["https://acme.example/jobs/7"]


async def test_model_is_the_last_resort(conn: sqlite3.Connection, tmp_path: Path) -> None:
    reply = {"description": "Full JD read by the model. " * 10, "apply_url": "/apply/7"}
    llm, claude = make_llm(conn, tmp_path, [reply])
    http = mock_http(lambda _: httpx.Response(200, text=SHELL))
    detail = await read_posting(http, "https://acme.example/jobs/7", llm=llm)
    assert detail.via == "enrich_detail@1"
    assert detail.apply_url == "https://acme.example/apply/7"
    assert len(claude.calls) == 1 and "Careers" in claude.calls[0].prompt


async def test_unloadable_page_raises_without_a_browser() -> None:
    from jobbot.sources.base import SourceError

    with pytest.raises(SourceError):
        await read_posting(mock_http(lambda _: httpx.Response(404)), "https://acme.example/gone")


# ── finding a LinkedIn job on the company's own board ───────────────────────


def test_slug_guesses() -> None:
    assert slug_guesses("The Culture Amp (CA) Pty Ltd") == ["cultureamp", "culture-amp", "culture"]
    assert slug_guesses("Lorikeet") == ["lorikeet"]
    assert slug_guesses("") == []


async def test_board_finder() -> None:
    calls: list[str] = []

    def site(request: httpx.Request) -> httpx.Response:
        calls.append(f"{request.url.host}{request.url.path}")
        if request.url.host == "api.ashbyhq.com" and request.url.path.endswith("/lorikeet"):
            return httpx.Response(200, json=json.loads(fixture("ats/ashby_lorikeet.json")))
        return httpx.Response(404)

    finder = BoardFinder(mock_http(site))
    hit = await finder.find("Lorikeet", "Recruiter")
    assert hit is not None and hit.apply_url and hit.apply_url.endswith("/application")
    assert await finder.find("Lorikeet", "Chief Wizard") is None
    assert len(calls) == 3  # one guess per vendor, and the company's boards are remembered


async def test_greenhouse_board_of_another_company_is_ignored() -> None:
    def site(request: httpx.Request) -> httpx.Response:
        if request.url.host == "boards-api.greenhouse.io":
            return httpx.Response(200, json=json.loads(fixture("ats/greenhouse_cultureamp.json")))
        return httpx.Response(404)

    # the "atlas" board exists but belongs to Culture Amp, not to Atlas Corp
    assert await BoardFinder(mock_http(site)).find("Atlas", "Director, Customer Success") is None
