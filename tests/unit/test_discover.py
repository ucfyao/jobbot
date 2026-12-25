from __future__ import annotations

import sqlite3
from pathlib import Path

from typer.testing import CliRunner

from jobbot.cli import app
from jobbot.db import repo
from jobbot.domain.models import Actor, Platform, RawJob, Status
from jobbot.pipeline import progress
from jobbot.pipeline.discover import discover
from jobbot.settings import Search, SearchQuery, SearchSettings
from jobbot.sources.base import SourceError


def job(title: str, company: str = "Acme", platform: Platform = Platform.LINKEDIN, **extra: object) -> RawJob:
    return RawJob(
        source=platform.value,
        source_id=f"{company}-{title}-{platform}",
        platform=platform,
        url=f"https://{platform}.test/{company}/{title}",
        title=title,
        company=company,
        location="Sydney, NSW",
        extra=dict(extra),
    )


class FakeSource:
    def __init__(self, name: str, results: dict[str, list[RawJob] | Exception]) -> None:
        self.name = name
        self.results = results
        self.warnings: list[str] = []
        self.queries: list[str] = []

    async def search(self, query: Search, *, limit: int) -> list[RawJob]:
        self.queries.append(query.keywords)
        result = self.results.get(query.keywords, [])
        if isinstance(result, Exception):
            raise result
        self.warnings.append(f"note for {query.keywords}")
        return result[:limit]


SEARCH = SearchSettings(
    queries=[SearchQuery(keywords="engineer"), SearchQuery(keywords="developer")],
    exclude_titles=["graduate"],
    keep_places=["Sydney"],
)


async def test_stores_new_jobs_and_merges_duplicates_across_sources(conn: sqlite3.Connection) -> None:
    linkedin = FakeSource("linkedin", {"engineer": [job("Software Engineer")]})
    boards = FakeSource("ats_boards", {"engineer": [job("Software Engineer", platform=Platform.GREENHOUSE)]})
    report = await discover(conn, [linkedin, boards], SEARCH)  # type: ignore[list-item]
    assert (report.sources[0].new, report.sources[1].new, report.sources[1].known) == (1, 0, 1)
    stored = repo.list_applications(conn)
    assert len(stored) == 1
    the_job = repo.get_job(conn, stored[0].job_id)
    assert the_job is not None and the_job.platform == Platform.LINKEDIN  # the first source's record is kept
    assert len(repo.job_sources(conn, the_job.id)) == 2
    assert {row["query"] for row in repo.job_sources(conn, the_job.id)} == {"engineer"}


async def test_exclusions_and_locations_are_not_stored(conn: sqlite3.Connection) -> None:
    source = FakeSource(
        "linkedin",
        {
            "engineer": [
                job("Graduate Engineer"),
                job("Engineer").model_copy(update={"location": "Singapore", "source_id": "sg"}),
                job("Engineer"),
            ]
        },
    )
    report = await discover(conn, [source], SEARCH)  # type: ignore[list-item]
    item = report.sources[0]
    assert (item.found, item.excluded, item.new) == (3, 2, 1)


async def test_a_job_that_was_no_match_does_not_hide_the_company_s_next_one(conn: sqlite3.Connection) -> None:
    first = FakeSource("linkedin", {"engineer": [job("Sales Engineer")]})
    await discover(conn, [first], SEARCH)  # type: ignore[list-item]
    [app] = repo.list_applications(conn)
    for status in (Status.SCORED, Status.GATED_OUT):
        repo.transition(conn, app.id, status, actor=Actor.SYSTEM)
    again = FakeSource("linkedin", {"engineer": [job("Sales Engineer"), job("Software Engineer")]})
    report = await discover(conn, [again], SEARCH)  # type: ignore[list-item]
    assert (report.sources[0].known, report.sources[0].new) == (1, 1)  # the same job is not scored again


async def test_a_failing_query_does_not_stop_the_rest(conn: sqlite3.Connection) -> None:
    flaky = FakeSource(
        "linkedin", {"engineer": SourceError("bot-check page"), "developer": [job("Developer")]}
    )
    healthy = FakeSource("jobspy", {"engineer": [job("Engineer", company="Other", platform=Platform.INDEED)]})
    report = await discover(conn, [flaky, healthy], SEARCH)  # type: ignore[list-item]
    assert flaky.queries == ["engineer", "developer"]
    assert report.sources[0].errors == ["'engineer': bot-check page", "note for developer"]
    assert report.new == 2
    assert flaky.warnings == []  # drained into the report


runner = CliRunner()


def test_add_a_pasted_jd(config_dir: Path) -> None:
    runner.invoke(app, ["init"])
    result = runner.invoke(
        app,
        ["add", "-", "--title", "Platform Engineer", "--company", "Acme"],
        input="We need a platform engineer.",
    )
    assert result.exit_code == 0, result.output
    assert "added job 1: Platform Engineer at Acme" in result.output
    again = runner.invoke(
        app, ["add", "-", "--title", "Platform Engineer", "--company", "Acme"], input="Same."
    )
    assert "already known as job 1" in again.output


def test_add_without_details_explains(config_dir: Path) -> None:
    runner.invoke(app, ["init"])
    result = runner.invoke(app, ["add", "-"], input="some JD")
    assert result.exit_code == 1
    assert "--title and --company" in result.output


def test_discover_reports_sources_that_cannot_run(config_dir: Path) -> None:
    runner.invoke(app, ["init"])
    result = runner.invoke(app, ["discover", "--source", "workday", "--source", "seek"])
    assert result.exit_code == 0, result.output
    assert "workday: nothing to search" in result.output
    assert "seek: nothing to search" in result.output
    assert "0 new postings" in result.output


async def test_discover_reports_each_source_and_query(conn: sqlite3.Connection) -> None:
    flaky = FakeSource(
        "linkedin", {"engineer": SourceError("bot-check page"), "developer": [job("Developer")]}
    )
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await discover(conn, [flaky], SEARCH)  # type: ignore[list-item]
    assert seen[0].kind == "start" and seen[0].total == 2
    assert [(e.result, e.label, e.text) for e in seen[1:]] == [
        ("error", "linkedin", "'engineer': bot-check page"),
        ("warn", "linkedin", "'developer': 1 found, 1 new"),  # FakeSource leaves a note per search
    ]


async def test_discover_warns_when_a_source_reports_a_warning(conn: sqlite3.Connection) -> None:
    source = FakeSource("linkedin", {"engineer": [job("Engineer")]})  # FakeSource adds a warning per search
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        report = await discover(conn, [source], SEARCH)  # type: ignore[list-item]
    assert [e.result for e in seen[1:]] == ["warn", "warn"]
    assert report.sources[0].errors == ["note for engineer", "note for developer"]


def test_a_search_that_is_off_is_not_made_and_its_place_not_accepted() -> None:
    search = SearchSettings.model_validate(
        {
            "country": "Australia",
            "queries": [
                {"keywords": "Engineer", "city": "Sydney"},
                {"keywords": "Engineer", "city": "Perth", "enabled": False},
            ],
        }
    )
    assert [s.location for s in search.searches()] == ["Sydney, Australia"]
    assert search.location_filter().accept_patterns == ["Sydney", "Australia"]
