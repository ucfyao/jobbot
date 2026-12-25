from __future__ import annotations

import sqlite3

import httpx

from jobbot.db import repo
from jobbot.domain.ats import initial_ats
from jobbot.domain.models import Ats, Platform, RawJob, Status
from jobbot.pipeline import progress
from jobbot.pipeline.enrich import enrich
from tests.sources.conftest import mock_http

JD = "Build payment systems in Python. " * 20
PAGE = "https://acme.example/careers/8"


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


def no_network(request: httpx.Request) -> httpx.Response:
    raise AssertionError(f"unexpected request to {request.url}")


async def test_jobs_listed_with_a_full_description_are_not_read_again(conn: sqlite3.Connection) -> None:
    job_id = store(conn, raw(Platform.INDEED, apply_url="https://jobs.lever.co/acme/1"))
    store(conn, raw(Platform.LINKEDIN, title="Other"))
    report = await enrich(conn, mock_http(no_network))
    assert (report.checked, report.enriched, report.pages_read) == (2, 2, 0)
    job = repo.get_job(conn, job_id)
    assert job is not None and job.ats == Ats.LEVER and job.enriched_at is not None
    assert (await enrich(conn, mock_http(no_network))).checked == 0  # done once


async def test_every_waiting_job_is_enriched_unless_a_limit_is_given(conn: sqlite3.Connection) -> None:
    for n in range(103):
        store(conn, raw(Platform.LINKEDIN, title=f"Engineer {n}"))
    report = await enrich(conn, mock_http(no_network), limit=1)
    assert (report.enriched, report.waiting) == (1, 102)
    report = await enrich(conn, mock_http(no_network))
    assert (report.enriched, report.waiting) == (102, 0)


async def test_short_description_reads_the_page(conn: sqlite3.Connection) -> None:
    link = "https://job-boards.greenhouse.io/acme/jobs/55/apply"
    html = (
        f'<html><body><div class="job-description"><p>{JD}</p></div><a href="{link}">Apply</a></body></html>'
    )
    job_id = store(conn, raw(Platform.MANUAL, url=PAGE, description=""))
    opened: list[str] = []

    async def render(url: str) -> str:
        opened.append(url)
        return html

    report = await enrich(conn, mock_http(no_network), render=render)
    assert opened == [PAGE] and report.pages_read == 1
    job = repo.get_job(conn, job_id)
    assert job is not None and "payment systems" in job.description
    assert job.apply_url == link and job.ats == Ats.GREENHOUSE


async def test_an_existing_apply_link_is_kept(conn: sqlite3.Connection) -> None:
    html = (
        f'<html><body><div class="job-description"><p>{JD}</p></div><a href="/apply">Apply</a></body></html>'
    )
    original = "https://jobs.ashbyhq.com/acme/1/application"
    job_id = store(conn, raw(Platform.MANUAL, url=PAGE, description="short", apply_url=original))
    await enrich(conn, mock_http(lambda _: httpx.Response(200, text=html)))
    job = repo.get_job(conn, job_id)
    assert job is not None and job.apply_url == original


async def test_unreadable_page_is_reported_and_not_retried(conn: sqlite3.Connection) -> None:
    store(conn, raw(Platform.MANUAL, url=PAGE, description=""))
    report = await enrich(conn, mock_http(lambda _: httpx.Response(404), retries=0))
    assert (report.enriched, report.no_description) == (1, 1)
    assert "HTTP 404" in report.errors[0]
    assert repo.pending(conn, repo.Stage.READ_POSTINGS) == []


async def test_enrich_never_changes_the_status(conn: sqlite3.Connection) -> None:
    job_id = store(conn, raw(Platform.LEVER, apply_url="https://jobs.lever.co/acme/gone"))
    await enrich(conn, mock_http(no_network))
    app = repo.application_for_job(conn, job_id)
    assert app is not None and app.status == Status.DISCOVERED  # liveness is asked when applying


def test_a_known_job_keeps_what_the_first_source_gave(conn: sqlite3.Connection) -> None:
    job_id = store(conn, raw(Platform.LINKEDIN, description="short"))
    store(conn, raw(Platform.INDEED, apply_url="https://jobs.lever.co/acme/3", source_id="other"))
    job = repo.get_job(conn, job_id)
    assert job is not None and job.apply_url is None and job.description == "short"
    assert len(repo.job_sources(conn, job_id)) == 2


async def test_enrich_reports_each_job(conn: sqlite3.Connection) -> None:
    store(conn, raw(Platform.INDEED, title="Full"))
    store(conn, raw(Platform.LINKEDIN, title="Empty", description=""))
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await enrich(conn, mock_http(no_network))
    assert seen[0].total == 2
    items = [(e.result, e.label, e.text) for e in seen[1:]]
    assert ("ok", "Acme · Full", "read") in items
    assert ("warn", "Acme · Empty", "no description: paste it on the job to score it") in items
    assert all(e.application_id for e in seen[1:])
