from __future__ import annotations

import dataclasses
import json
import sqlite3
from pathlib import Path
from typing import Any

import pytest

from jobbot.domain.models import Platform
from jobbot.llm.cache import Cache
from jobbot.llm.client import LLM
from jobbot.settings import CareerPage, Search, Settings
from jobbot.sources.base import SourceError
from jobbot.sources.jobspy import JobSpySource, row_to_job
from jobbot.sources.smartextract import SmartExtractSource, clean_html, json_ld_jobs
from tests.fakes import FakeProvider
from tests.sources.conftest import fixture

QUERY = Search(
    keywords="software engineer", location="Sydney, New South Wales, Australia", country="Australia"
)


def test_jobspy_rows() -> None:
    rows = json.loads(fixture("jobspy/indeed.json"))
    job = row_to_job(rows[0])
    assert job is not None
    assert job.platform == Platform.INDEED and job.source == "indeed"
    assert (job.title, job.company) == ("Software Engineer", "BAE Systems")
    assert job.apply_url == "https://jobsearch.baesystems.com/job/software-engineer-226747225"
    assert job.posted_at is not None
    no_direct = row_to_job(rows[1])
    assert no_direct is not None and no_direct.apply_url is None


def test_jobspy_nan_salary_and_missing_fields() -> None:
    nan = float("nan")
    row = {"job_url": "u", "title": "T", "company": "C", "min_amount": 120000.0, "max_amount": 150000.0}
    row |= {
        "currency": "AUD",
        "interval": "yearly",
        "job_url_direct": nan,
        "is_remote": True,
        "site": "indeed",
    }
    job = row_to_job(row)
    assert job is not None
    assert job.salary == "AUD 120,000-150,000/yearly"
    assert job.apply_url is None and job.work_mode == "remote"
    assert row_to_job({"job_url": "u", "title": nan, "company": "C"}) is None


async def test_jobspy_source_passes_the_query() -> None:
    seen: dict[str, Any] = {}

    def scrape(**kwargs: Any) -> list[dict]:
        seen.update(kwargs)
        return json.loads(fixture("jobspy/indeed.json"))

    jobs = await JobSpySource(max_age_days=3, scrape=scrape).search(QUERY, limit=2)
    assert len(jobs) == 2
    assert seen["search_term"] == "software engineer" and seen["hours_old"] == 72
    assert seen["country_indeed"] == "australia" and seen["results_wanted"] == 2


async def test_jobspy_errors_become_source_errors() -> None:
    def scrape(**_: Any) -> list[dict]:
        raise RuntimeError("Bad response status code: 403")

    with pytest.raises(SourceError, match="403"):
        await JobSpySource(scrape=scrape).search(QUERY, limit=5)


async def test_jobspy_skips_a_country_without_indeed() -> None:
    def scrape(**kwargs: object) -> list[dict]:
        raise AssertionError("not called")

    source = JobSpySource(scrape=scrape)
    assert await source.search(Search("nurse", "Narnia", "Narnia"), limit=5) == []
    assert source.warnings == ["'nurse': Indeed has no site for Narnia"]


PAGE = CareerPage(name="Acme", url="https://acme.example/careers")

JSON_LD_HTML = """<html><head><script type="application/ld+json">
{"@context": "https://schema.org", "@graph": [
  {"@type": "Organization", "name": "Acme"},
  {"@type": "JobPosting", "title": "Senior Software Engineer", "url": "/careers/42",
   "datePosted": "2026-12-01", "description": "<p>Build <b>things</b></p>",
   "jobLocation": {"@type": "Place", "address": {"addressLocality": "Sydney", "addressCountry": "AU"}}}
]}</script></head><body></body></html>"""


def test_json_ld_postings() -> None:
    jobs = json_ld_jobs(PAGE, JSON_LD_HTML)
    assert len(jobs) == 1
    job = jobs[0]
    assert job.url == "https://acme.example/careers/42"
    assert job.location == "Sydney, AU" and job.company == "Acme"
    assert job.description == "Build **things**"


def test_clean_html_keeps_links_and_text_only() -> None:
    html = '<html><body><nav>menu</nav><main><div class="x" style="y"><a href="/j/1">Engineer</a></div>'
    html += "<script>track()</script>" + "<p>filler</p>" * 100 + "</main></body></html>"
    cleaned = clean_html(html)
    assert '<a href="/j/1">Engineer</a>' in cleaned
    assert "menu" not in cleaned and "track" not in cleaned and "style" not in cleaned


def make_llm(conn: sqlite3.Connection, tmp_path: Path, replies: list) -> tuple[LLM, FakeProvider]:
    claude = FakeProvider(replies)
    llm = LLM(
        Settings(data_dir=tmp_path),
        conn,
        providers={"claude": claude, "codex": FakeProvider()},  # type: ignore[dict-item]
        cache=Cache(tmp_path / "cache"),
    )
    return llm, claude


async def test_model_reads_pages_without_json_ld(conn: sqlite3.Connection, tmp_path: Path) -> None:
    listing = {
        "jobs": [
            {"title": "Software Engineer", "url": "/j/1", "location": "Sydney"},
            {"title": "Office Manager", "url": "/j/2", "location": "Sydney"},
        ]
    }
    llm, claude = make_llm(conn, tmp_path, [listing])
    renders: list[str] = []

    async def render(url: str) -> str:
        renders.append(url)
        return "<html><body><main><a href='/j/1'>Software Engineer</a></main></body></html>"

    source = SmartExtractSource([PAGE], llm, render=render)
    jobs = await source.search(QUERY, limit=10)
    assert [job.url for job in jobs] == ["https://acme.example/j/1"]  # titles holding "software engineer"
    assert jobs[0].extra["via"] == "smartextract@1"
    managers = await source.search(dataclasses.replace(QUERY, keywords="manager"), limit=10)
    assert [job.title for job in managers] == ["Office Manager"]
    assert len(renders) == 1 and len(claude.calls) == 1  # one render and one call per page per run
    assert "Acme" in claude.calls[0].prompt


async def test_json_ld_page_needs_no_model(conn: sqlite3.Connection, tmp_path: Path) -> None:
    llm, claude = make_llm(conn, tmp_path, [])

    async def render(_: str) -> str:
        return JSON_LD_HTML

    jobs = await SmartExtractSource([PAGE], llm, render=render).search(QUERY, limit=10)
    assert len(jobs) == 1 and claude.calls == []


async def test_unreadable_page_is_a_warning(tmp_path: Path) -> None:
    async def render(url: str) -> str:
        raise SourceError(f"could not load {url}")

    source = SmartExtractSource([PAGE], None, render=render)
    assert await source.search(QUERY, limit=10) == []
    assert "could not load" in source.warnings[0]
