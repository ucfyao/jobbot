from __future__ import annotations

import sqlite3

import httpx

from jobbot.db import repo
from jobbot.domain.ats import initial_ats
from jobbot.domain.models import Ats, Platform, RawJob, Status
from jobbot.pipeline.enrich import enrich
from tests.sources.conftest import mock_http

JD = "Build payment systems in Python. " * 20


def raw(platform: Platform, title: str = "Engineer", **fields: object) -> RawJob:
    base: dict = {
        "source": platform.value,
        "source_id": f"{platform}-{title}",
        "platform": platform,
        "url": f"https://{platform}.example/{title}",
        "title": title,
        "company": "Acme",
        "location": "Sydney",
        "description": JD,
    }
    return RawJob.model_validate(base | fields)


def store(conn: sqlite3.Connection, job: RawJob) -> int:
    stored, _ = repo.add_discovered(conn, job, ats=initial_ats(job))
    return stored.id


class Board:
    """A stand-in BoardFinder."""

    def __init__(self, hit: RawJob | None = None) -> None:
        self.hit = hit
        self.asked: list[tuple[str, str]] = []

    async def find(self, company: str, title: str) -> RawJob | None:
        self.asked.append((company, title))
        return self.hit


def site(routes: dict[str, httpx.Response]):
    def handler(request: httpx.Request) -> httpx.Response:
        return routes.get(str(request.url), httpx.Response(404))

    return handler


async def test_closed_posting_is_skipped(conn: sqlite3.Connection) -> None:
    url = "https://jobs.lever.co/acme/1111"
    job_id = store(conn, raw(Platform.LEVER, apply_url=url, url=url))
    report = await enrich(conn, mock_http(site({url: httpx.Response(404)})), finder=Board())  # type: ignore[arg-type]
    assert (report.closed, report.enriched) == (1, 0)
    job = repo.get_job(conn, job_id)
    assert job is not None and job.closed_at is not None
    app = repo.application_for_job(conn, job_id)
    assert app is not None and app.status == Status.SKIPPED
    assert repo.events_for(conn, app.id)[-1].note == "posting closed"


async def test_open_posting_is_enriched_once(conn: sqlite3.Connection) -> None:
    url = "https://jobs.lever.co/acme/2222"
    store(conn, raw(Platform.LEVER, apply_url=url, url=url))
    http = mock_http(site({url: httpx.Response(200, text="ok")}))
    assert (await enrich(conn, http, finder=Board())).enriched == 1  # type: ignore[arg-type]
    assert (await enrich(conn, http, finder=Board())).checked == 0  # type: ignore[arg-type]


async def test_linkedin_external_job_found_on_the_company_board(conn: sqlite3.Connection) -> None:
    job_id = store(conn, raw(Platform.LINKEDIN, extra={"easy_apply": False}))
    board_url = "https://jobs.ashbyhq.com/acme/9/application"
    board = Board(raw(Platform.ASHBY, apply_url=board_url, url=board_url))
    report = await enrich(conn, mock_http(site({board_url: httpx.Response(200)})), finder=board)  # type: ignore[arg-type]
    assert board.asked == [("Acme", "Engineer")]
    assert report.links_found == 1
    job = repo.get_job(conn, job_id)
    assert job is not None and job.apply_url == board_url and job.ats == Ats.ASHBY


async def test_easy_apply_jobs_need_nothing(conn: sqlite3.Connection) -> None:
    store(conn, raw(Platform.LINKEDIN, extra={"easy_apply": True}))
    board = Board()
    requests: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(str(request.url))
        return httpx.Response(500)

    report = await enrich(conn, mock_http(handler), finder=board)  # type: ignore[arg-type]
    assert report.enriched == 1 and board.asked == [] and requests == []


async def test_company_page_link_is_followed_to_its_ats(conn: sqlite3.Connection) -> None:
    page = "https://acme.example/careers/7"
    ats_link = "https://job-boards.greenhouse.io/acme/jobs/55"
    html = (
        f'<html><body><div id="job-description"><p>{JD}</p></div><a href="{ats_link}">Apply</a></body></html>'
    )
    job_id = store(conn, raw(Platform.INDEED, apply_url=page))
    routes = {
        page: httpx.Response(200, text=html),
        ats_link: httpx.Response(200, text="<title>Engineer</title>"),
    }
    report = await enrich(conn, mock_http(site(routes)), finder=Board())  # type: ignore[arg-type]
    assert report.enriched == 1
    job = repo.get_job(conn, job_id)
    assert job is not None and job.apply_url == ats_link and job.ats == Ats.GREENHOUSE


async def test_manual_job_gets_its_description_from_the_page(conn: sqlite3.Connection) -> None:
    page = "https://acme.example/careers/8"
    html = f'<html><body><div class="job-description"><p>{JD}</p></div></body></html>'
    job_id = store(conn, raw(Platform.MANUAL, url=page, description=""))
    report = await enrich(conn, mock_http(site({page: httpx.Response(200, text=html)})), finder=Board())  # type: ignore[arg-type]
    assert report.enriched == 1
    job = repo.get_job(conn, job_id)
    assert job is not None and "payment systems" in job.description


async def test_unreadable_job_without_description_is_retried_later(conn: sqlite3.Connection) -> None:
    store(conn, raw(Platform.MANUAL, url="https://acme.example/careers/9", description=""))
    report = await enrich(conn, mock_http(site({}), retries=0), finder=Board())  # type: ignore[arg-type]
    assert (report.retry_later, report.enriched) == (1, 0)
    assert "HTTP 404" in report.errors[0]
    assert len(repo.pending(conn, repo.Stage.ENRICH)) == 1


def test_a_second_source_fills_the_missing_link_and_description(conn: sqlite3.Connection) -> None:
    job_id = store(conn, raw(Platform.LINKEDIN, description="short"))
    link = "https://jobs.lever.co/acme/3333"
    store(conn, raw(Platform.INDEED, apply_url=link, source_id="other"))
    job = repo.get_job(conn, job_id)
    assert job is not None
    assert job.apply_url == link and job.ats == Ats.LEVER and job.description == JD
