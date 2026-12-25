"""Which sources run: the sites in search.sites, and every company in employers.yaml."""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

from jobbot.settings import Employers, Settings
from jobbot.sources.ats_boards import AtsBoardsSource
from jobbot.sources.base import Source
from jobbot.sources.common import Http
from jobbot.sources.jobspy import JobSpySource
from jobbot.sources.linkedin import LinkedInSource
from jobbot.sources.smartextract import SmartExtractSource
from jobbot.sources.workday import WorkdaySource

if TYPE_CHECKING:
    from jobbot.llm.client import LLM


def build_sources(
    settings: Settings,
    employers: Employers,
    http: Http,
    *,
    llm: LLM | None = None,
    skip_company: Callable[[str], bool] | None = None,
    only: set[str] | None = None,
) -> tuple[list[Source], list[str]]:
    """The enabled sources, and notes on enabled ones that cannot run."""
    sites = settings.search.sites
    age = settings.search.max_age_days
    locations = settings.search.location_filter()
    sources: list[Source] = []
    notes: list[str] = []

    def wanted(name: str, enabled: bool) -> bool:
        return name in only if only is not None else enabled

    if wanted("linkedin", "linkedin" in sites):
        sources.append(LinkedInSource(http, max_age_days=age, skip_company=skip_company))
    if wanted("jobspy", "indeed" in sites):
        from jobbot.sources.jobspy import indeed_country

        countries = {search.country for search in settings.search.searches()}
        if countries and not any(indeed_country(country) for country in countries):
            named = ", ".join(sorted(country or "an empty country" for country in countries))
            notes.append(f"indeed: no Indeed site for {named}")
        else:
            sources.append(JobSpySource(name="indeed", sites=["indeed"], max_age_days=age))
    boards = bool(employers.greenhouse or employers.lever or employers.ashby)
    if boards and wanted("ats_boards", True):
        sources.append(AtsBoardsSource(http, employers, locations=locations))
    if employers.workday and wanted("workday", True):
        sources.append(WorkdaySource(http, employers.workday, locations=locations))
    if employers.career_pages and wanted("smartextract", True):
        sources.append(SmartExtractSource(employers.career_pages, llm, locations=locations))
    if only:
        built = {"indeed": "jobspy"}
        missing = only - {built.get(source.name, source.name) for source in sources}
        notes += [f"{name}: nothing to search" for name in sorted(missing)]
    return sources, notes
