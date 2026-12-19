"""Greenhouse, Lever, Ashby and Workday against saved API responses."""

from __future__ import annotations

import json

import httpx
import pytest

from jobbot.domain.models import Platform
from jobbot.settings import Board, Employers, LocationFilters, SearchQuery, WorkdayTenant
from jobbot.sources.ats_boards import AtsBoardsSource, ashby_job, greenhouse_job, lever_job
from jobbot.sources.base import SourceError
from jobbot.sources.workday import WorkdaySource
from tests.sources.conftest import fixture, mock_http


def load(name: str):
    return json.loads(fixture(name))


def test_greenhouse_job() -> None:
    item = load("ats/greenhouse_cultureamp.json")["jobs"][0]
    job = greenhouse_job(Board(slug="cultureamp"), item)
    assert job.platform == Platform.GREENHOUSE
    assert job.company == "Culture Amp"  # the board's own company_name
    assert job.title == "Director, Customer Success"
    assert job.url == job.apply_url == "https://job-boards.greenhouse.io/cultureamp/jobs/8304707"
    assert "&lt;" not in job.description and "<p>" not in job.description
    assert job.posted_at is not None


def test_lever_job_joins_description_sections() -> None:
    job = lever_job(Board(slug="palantir"), load("ats/lever_palantir.json")[0])
    assert job.company == "Palantir"
    assert job.location == "Singapore, Singapore"
    assert job.apply_url and job.apply_url.endswith("/apply")
    assert "What We Require" in job.description
    assert job.work_mode == "hybrid"


def test_ashby_job_locations_and_remote() -> None:
    items = load("ats/ashby_lorikeet.json")["jobs"]
    onsite, remote = ashby_job(Board(slug="lorikeet"), items[0]), ashby_job(Board(slug="lorikeet"), items[1])
    assert onsite.location == "Sydney, Australia HQ / US - Remote"  # secondary locations joined
    assert onsite.apply_url and onsite.apply_url.endswith("/application")
    assert remote.work_mode == "remote" and "US - Remote" in remote.location


def test_board_display_name() -> None:
    assert Board.model_validate("safety-culture").company == "Safety Culture"
    assert Board.model_validate({"slug": "x", "name": "SafetyCulture"}).company == "SafetyCulture"


class Boards:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request.url.host + request.url.path)
        if "greenhouse" in request.url.host:
            return httpx.Response(200, json=load("ats/greenhouse_cultureamp.json"))
        if "lever" in request.url.host:
            return httpx.Response(404)
        return httpx.Response(200, json=load("ats/ashby_lorikeet.json"))


async def test_boards_are_fetched_once_and_matched_by_title() -> None:
    site = Boards()
    employers = Employers(greenhouse=["cultureamp"], lever=["gone"], ashby=["lorikeet"])  # type: ignore[list-item]
    source = AtsBoardsSource(mock_http(site), employers)
    assert await source.search(SearchQuery(keywords="engineer"), limit=100) == []  # no engineers listed here
    executives = await source.search(SearchQuery(keywords="Account Executive"), limit=100)
    assert {job.title.strip() for job in executives} == {"Account Executive"}
    success = await source.search(SearchQuery(keywords="customer success"), limit=100)
    assert {job.title for job in success} == {"Director, Customer Success"} and len(success) == 3
    assert len(site.calls) == 3  # each board once, the failing one included

    assert source.warnings == ["lever board 'gone': HTTP 404 from https://api.lever.co/v0/postings/gone"]


async def test_all_boards_failing_fails_the_source() -> None:
    source = AtsBoardsSource(mock_http(lambda _: httpx.Response(404)), Employers(lever=["a"]))  # type: ignore[list-item]
    with pytest.raises(SourceError, match="every configured job board failed"):
        await source.search(SearchQuery(keywords="x"), limit=5)


REA = WorkdayTenant(name="REA Group", tenant="reagroup", site="reacareers", host="wd3")


def workday_site(request: httpx.Request) -> httpx.Response:
    if request.method == "POST":
        assert request.url.path == "/wday/cxs/reagroup/reacareers/jobs"
        body = json.loads(request.content)
        assert body["searchText"] == "manager"
        if body["offset"] > 0:  # the fixture holds the first page only
            return httpx.Response(200, json={"total": 7, "jobPostings": []})
        return httpx.Response(200, json=load("workday/reagroup_list.json"))
    return httpx.Response(200, json=load("workday/reagroup_detail.json"))


BRISBANE = LocationFilters(accept_patterns=["Brisbane"])


async def test_workday_filters_by_location_then_fetches_details() -> None:
    source = WorkdaySource(mock_http(workday_site), [REA], locations=BRISBANE)
    jobs = await source.search(SearchQuery(keywords="manager"), limit=10)
    assert len(jobs) == 1
    job = jobs[0]
    assert job.platform == Platform.WORKDAY and job.company == "REA Group"
    assert job.source_id == "R0015887"
    assert job.apply_url and job.apply_url.startswith(
        "https://reagroup.wd3.myworkdayjobs.com/reacareers/job/"
    )
    assert len(job.description) > 500


async def test_workday_hidden_locations_are_filtered_out() -> None:
    # ApplyPilot reads only the list's location text: "2 Locations" matches no accept pattern
    source = WorkdaySource(
        mock_http(workday_site), [REA], locations=LocationFilters(accept_patterns=["Sydney"])
    )
    jobs = await source.search(SearchQuery(keywords="manager"), limit=10)
    assert len(jobs) == 1  # "Sydney, NSW" passes; "2 Locations" does not


async def test_workday_site_failure() -> None:
    source = WorkdaySource(mock_http(lambda _: httpx.Response(500), retries=0), [REA])
    with pytest.raises(SourceError, match="every configured Workday site failed"):
        await source.search(SearchQuery(keywords="manager"), limit=5)
    assert "REA Group" in source.warnings[0]


async def test_boards_filter_locations_before_the_limit() -> None:
    austin = LocationFilters(accept_patterns=["Austin"])
    source = AtsBoardsSource(mock_http(Boards()), Employers(greenhouse=["cultureamp"]), locations=austin)  # type: ignore[list-item]
    jobs = await source.search(SearchQuery(keywords="customer success"), limit=1)
    assert [job.location for job in jobs] == ["Austin TX"]  # the third posting, not the first two
