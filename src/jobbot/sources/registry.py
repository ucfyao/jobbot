"""Which sources run, from settings.platforms and employers.yaml."""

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
    on = settings.platforms
    age = settings.search.max_age_days
    locations = settings.search.location_filter()
    sources: list[Source] = []
    notes: list[str] = []

    def wanted(name: str, enabled: bool) -> bool:
        return name in only if only is not None else enabled

    if wanted("linkedin", on.linkedin):
        sources.append(LinkedInSource(http, max_age_days=age, skip_company=skip_company))
    if wanted("jobspy", on.jobspy):
        from jobbot.sources.jobspy import indeed_country

        countries = {search.country for search in settings.search.searches()}
        if countries and not any(indeed_country(country) for country in countries):
            named = ", ".join(sorted(country or "an empty country" for country in countries))
            notes.append(f"indeed: no Indeed site for {named}")
        else:
            sources.append(JobSpySource(name="indeed", sites=["indeed"], max_age_days=age))
    if wanted("ats_boards", on.ats_boards):
        if employers.greenhouse or employers.lever or employers.ashby:
            sources.append(AtsBoardsSource(http, employers, locations=locations))
        else:
            notes.append("ats_boards: no greenhouse/lever/ashby boards in employers.yaml")
    if wanted("workday", on.workday):
        if employers.workday:
            sources.append(WorkdaySource(http, employers.workday, locations=locations))
        else:
            notes.append("workday: no Workday sites in employers.yaml")
    if wanted("smartextract", on.smartextract):
        if employers.career_pages:
            sources.append(SmartExtractSource(employers.career_pages, llm, locations=locations))
        else:
            notes.append("smartextract: no career_pages in employers.yaml")
    if wanted("seek", on.seek):
        notes.append("seek: not available (blocked by Cloudflare without a proxy)")
    return sources, notes
