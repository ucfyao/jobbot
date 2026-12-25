from __future__ import annotations

import json
from pathlib import Path

import httpx
import pytest

from jobbot.domain.ats import detect_ats, initial_ats
from jobbot.domain.models import Ats, Platform, RawJob
from jobbot.settings import Employers, Settings
from jobbot.sources.manual import NeedsDetails, fetch_url, from_details
from jobbot.sources.registry import build_sources
from tests.sources.conftest import fixture, mock_http


@pytest.mark.parametrize(
    ("url", "ats"),
    [
        ("https://job-boards.greenhouse.io/cultureamp/jobs/8304707", Ats.GREENHOUSE),
        ("https://www.canva.com/careers/jobs/x/?gh_jid=123", Ats.GREENHOUSE),
        ("https://jobs.lever.co/palantir/abc/apply", Ats.LEVER),
        ("https://jobs.ashbyhq.com/Lorikeet/abc/application", Ats.ASHBY),
        ("https://reagroup.wd3.myworkdayjobs.com/reacareers/job/x", Ats.WORKDAY),
        ("https://apply.workable.com/acme/j/123", Ats.WORKABLE),
        ("https://www.seek.com.au/job/123", Ats.SEEK),
        ("mailto:jobs@acme.com", Ats.EMAIL),
        ("https://jobsearch.baesystems.com/job/1", Ats.OTHER),
        ("https://notlever.co.evil.com/x", Ats.OTHER),
        (None, Ats.UNKNOWN),
    ],
)
def test_detect_ats(url: str | None, ats: Ats) -> None:
    assert detect_ats(url) == ats


def test_initial_ats(raw_job: RawJob) -> None:
    assert initial_ats(raw_job) == Ats.UNKNOWN
    assert initial_ats(raw_job.model_copy(update={"extra": {"easy_apply": True}})) == Ats.EASY_APPLY
    indeed = raw_job.model_copy(
        update={"platform": Platform.INDEED, "apply_url": "https://jobs.lever.co/a/b"}
    )
    assert initial_ats(indeed) == Ats.LEVER
    assert initial_ats(raw_job.model_copy(update={"platform": Platform.WORKDAY})) == Ats.WORKDAY


REA_JOB = "/job/Fortitude-Valley-Brisbane-QLD/Account-Partner---New-Homes_R0015887"


def handler(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    if path == "/v1/boards/cultureamp/jobs/8304707":
        return httpx.Response(200, json=json.loads(fixture("ats/greenhouse_cultureamp.json"))["jobs"][0])
    if path.startswith("/jobs-guest/jobs/api/jobPosting/4501929633"):
        return httpx.Response(200, text=fixture("linkedin/posting_easy_apply.html"))
    if path == "/wday/cxs/reagroup/reacareers" + REA_JOB:
        return httpx.Response(200, json=json.loads(fixture("workday/reagroup_detail.json")))
    if path == "/posting-api/job-board/Lorikeet":
        return httpx.Response(200, json=json.loads(fixture("ats/ashby_lorikeet.json")))
    return httpx.Response(404)


@pytest.mark.parametrize(
    ("url", "platform", "title"),
    [
        (
            "https://job-boards.greenhouse.io/cultureamp/jobs/8304707",
            Platform.GREENHOUSE,
            "Director, Customer Success",
        ),
        (
            "https://www.linkedin.com/jobs/view/java-software-engineer-at-zone-4501929633/?trk=x",
            Platform.LINKEDIN,
            "Java Software Engineer",
        ),
        (
            "https://reagroup.wd3.myworkdayjobs.com/en-US/reacareers/job/Fortitude-Valley-Brisbane-QLD/"
            "Account-Partner---New-Homes_R0015887",
            Platform.WORKDAY,
            "Account Partner - New Homes",
        ),
        (
            "https://jobs.ashbyhq.com/Lorikeet/7c5d5246-4d18-41c4-a972-b87fdebccf06",
            Platform.ASHBY,
            "Pitch us a role",
        ),
    ],
)
async def test_known_links_are_read_in_full(url: str, platform: Platform, title: str) -> None:
    job = await fetch_url(mock_http(handler), url)
    assert job is not None
    assert (job.platform, job.title, job.source) == (platform, title, "manual")
    assert job.description


async def test_unknown_link_is_none() -> None:
    assert await fetch_url(mock_http(handler), "https://careers.acme.example/jobs/1") is None


def test_details_are_required_for_unknown_links() -> None:
    with pytest.raises(NeedsDetails):
        from_details(url="https://careers.acme.example/jobs/1", title="", company="Acme")
    job = from_details(url=None, title="Engineer", company="Acme", description="JD text")
    assert job.platform == Platform.MANUAL and job.url == "" and job.source_id


def test_registry_follows_settings(tmp_path: Path) -> None:
    http = mock_http(handler)
    sources, notes = build_sources(Settings(), Employers(), http)
    assert [source.name for source in sources] == ["linkedin", "indeed"] and notes == []
    settings = Settings.model_validate({"search": {"sites": ["indeed"]}})

    employers = Employers.model_validate(
        {"lever": ["palantir"], "workday": [{"name": "R", "tenant": "r", "site": "s"}]}
    )
    # A company that is listed is searched, with no switch of its own.
    sources, _ = build_sources(settings, employers, http)
    assert [source.name for source in sources] == ["indeed", "ats_boards", "workday"]
    sources, notes = build_sources(settings, employers, http, only={"ats_boards", "smartextract"})
    assert [source.name for source in sources] == ["ats_boards"]
    assert notes == ["smartextract: nothing to search"]


def test_indeed_is_left_out_where_it_has_no_site(tmp_path: Path) -> None:
    http = mock_http(handler)
    search = {"country": "Narnia", "queries": [{"keywords": "Nurse"}]}
    settings = Settings.model_validate({"search": search})
    sources, notes = build_sources(settings, Employers(), http)
    assert [source.name for source in sources] == ["linkedin"]
    assert "indeed: no Indeed site for Narnia" in notes
