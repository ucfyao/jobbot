from __future__ import annotations

import httpx
import pytest

from jobbot.domain.models import Platform
from jobbot.settings import Search
from jobbot.sources.base import SourceError
from jobbot.sources.linkedin import LinkedInSource, parse_cards, parse_posting, search_params
from tests.sources.conftest import CHALLENGE, fixture, mock_http

QUERY = Search(
    keywords="software engineer", location="Sydney, New South Wales, Australia", country="Australia"
)


def test_parse_cards() -> None:
    cards = parse_cards(fixture("linkedin/search.html"))
    assert len(cards) == 10
    first = cards[0]
    assert (first.id, first.title, first.company) == ("4430896356", "C++ Software Engineer", "IMC Trading")
    assert first.location == "Sydney, New South Wales, Australia"
    assert first.posted == "2026-12-13"


def test_parse_easy_apply_posting() -> None:
    job = parse_posting("4501929633", fixture("linkedin/posting_easy_apply.html"))
    assert job.platform == Platform.LINKEDIN
    assert job.url == "https://www.linkedin.com/jobs/view/4501929633/"
    assert (job.title, job.company, job.location) == (
        "Java Software Engineer",
        "Zone IT Solutions",
        "Greater Sydney Area",
    )
    assert "Kafka" in job.description
    assert job.extra["easy_apply"] is True
    assert job.extra["Employment type"] == "Full-time"


def test_parse_external_apply_posting() -> None:
    job = parse_posting("4405491704", fixture("linkedin/posting_offsite.html"))
    assert job.title and job.company
    assert job.extra["easy_apply"] is False
    assert job.apply_url is None  # the guest page never shows the external link


def test_search_params() -> None:
    assert search_params(QUERY, 20, 7)["f_TPR"] == "r604800"
    assert "f_TPR" not in search_params(QUERY, 0, 0)
    assert search_params(QUERY, 20, 7)["start"] == "20"


class Site:
    """A fake LinkedIn: one page of cards, then an empty page; the first detail page is a bot check."""

    def __init__(self) -> None:
        self.requests: list[str] = []
        self.challenged = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(str(request.url))
        if "seeMoreJobPostings" in request.url.path:
            start = request.url.params["start"]
            return httpx.Response(200, text=fixture("linkedin/search.html") if start == "0" else "<ul></ul>")
        if not self.challenged:
            self.challenged = True
            return httpx.Response(200, text=CHALLENGE)
        return httpx.Response(200, text=fixture("linkedin/posting_easy_apply.html"))


async def test_search_pages_and_fetches_details() -> None:
    site = Site()
    jobs = await LinkedInSource(mock_http(site)).search(QUERY, limit=50)
    assert len(jobs) == 10
    first = jobs[0]
    # the bot-check detail page is not retried: the job keeps its card's data
    assert (first.source_id, first.title, first.company) == (
        "4430896356",
        "C++ Software Engineer",
        "IMC Trading",
    )
    assert first.description == "" and first.posted_at is not None
    assert jobs[1].description and jobs[1].extra["easy_apply"] is True
    assert sum("start=10" in url for url in site.requests) == 1  # paged once more, found nothing, stopped
    assert sum("jobPosting/" in url for url in site.requests) == 10


async def test_search_respects_limit_and_skips_known_companies() -> None:
    site = Site()
    source = LinkedInSource(mock_http(site), skip_company=lambda company: company == "IMC Trading")
    jobs = await source.search(QUERY, limit=3)
    assert len(jobs) == 3
    assert all(job.source_id != "4430896356" for job in jobs)
    assert not any("4430896356" in url for url in site.requests if "jobPosting/" in url)


async def test_first_page_without_jobs_is_a_warning() -> None:
    source = LinkedInSource(mock_http(lambda _: httpx.Response(200, text=CHALLENGE)))
    assert await source.search(QUERY, limit=5) == []
    assert source.warnings == ["no jobs on the first page for 'software engineer' (blocked?)"]


async def test_first_page_error_fails_the_source() -> None:
    with pytest.raises(SourceError, match="HTTP 503"):
        await LinkedInSource(mock_http(lambda _: httpx.Response(503), retries=1)).search(QUERY, limit=5)


async def test_failed_detail_is_a_warning() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if "seeMoreJobPostings" in request.url.path:
            start = request.url.params["start"]
            return httpx.Response(200, text=fixture("linkedin/search.html") if start == "0" else "")
        return httpx.Response(410)

    source = LinkedInSource(mock_http(handler))
    assert await source.search(QUERY, limit=2) == []
    assert len(source.warnings) == 10 and "HTTP 410" in source.warnings[0]
