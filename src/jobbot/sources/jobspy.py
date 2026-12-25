"""Indeed through the python-jobspy library.

The library is synchronous and pandas-based, so it runs in a worker thread. Indeed sometimes gives the
employer's own apply link (`job_url_direct`). LinkedIn is searched by sources/linkedin.py.
"""

from __future__ import annotations

import asyncio
import math
from collections.abc import Callable, Iterable
from datetime import date, datetime
from typing import Any

from jobbot.domain.models import Platform, RawJob
from jobbot.settings import Search
from jobbot.sources.base import SourceError
from jobbot.sources.common import parse_time

Scrape = Callable[..., Any]

_PLATFORMS = {"indeed": Platform.INDEED, "linkedin": Platform.LINKEDIN, "glassdoor": Platform.GLASSDOOR}


def _value(raw: object) -> str:
    if raw is None or (isinstance(raw, float) and math.isnan(raw)):
        return ""
    return str(raw).strip()


def _salary(row: dict[str, Any]) -> str | None:
    low, high = _value(row.get("min_amount")), _value(row.get("max_amount"))
    if not low:
        return None
    currency, interval = _value(row.get("currency")), _value(row.get("interval"))
    text = f"{currency} {int(float(low)):,}" + (f"-{int(float(high)):,}" if high else "")
    return f"{text.strip()}/{interval}" if interval else text.strip()


def _posted(raw: object) -> datetime | None:
    if isinstance(raw, datetime):
        return parse_time(raw.isoformat())
    if isinstance(raw, date):
        return parse_time(raw.isoformat())
    return parse_time(_value(raw) or None)


def row_to_job(row: dict[str, Any]) -> RawJob | None:
    url, title, company = _value(row.get("job_url")), _value(row.get("title")), _value(row.get("company"))
    if not (url and title and company):
        return None
    site = _value(row.get("site")) or "indeed"
    return RawJob(
        source=site,
        source_id=_value(row.get("id")) or url,
        platform=_PLATFORMS.get(site, Platform.INDEED),
        url=url,
        apply_url=_value(row.get("job_url_direct")) or None,
        title=title,
        company=company,
        location=_value(row.get("location")),
        description=_value(row.get("description")),
        salary=_salary(row),
        work_mode="remote" if row.get("is_remote") is True else None,
        posted_at=_posted(row.get("date_posted")),
        extra={"job_type": _value(row.get("job_type")) or None},
    )


def _default_scrape(**kwargs: Any) -> Any:
    from jobspy import scrape_jobs  # slow import (pandas); only when the source runs

    return scrape_jobs(**kwargs)


def indeed_country(country: str) -> str | None:
    """The name Indeed (jobspy) knows the country by, or None where Indeed has no site."""
    from jobspy.model import Country  # slow import (pandas): only when asked

    try:
        return Country(country.strip()).value if country.strip() else None
    except ValueError:
        return None


class JobSpySource:
    def __init__(
        self,
        *,
        name: str = "jobspy",
        sites: Iterable[str] = ("indeed",),
        max_age_days: int = 7,
        scrape: Scrape | None = None,
    ) -> None:
        self.name = name
        self.sites = list(sites)
        self.max_age_days = max_age_days
        self.scrape = scrape or _default_scrape
        self.warnings: list[str] = []

    async def search(self, query: Search, *, limit: int) -> list[RawJob]:
        country = indeed_country(query.country)
        if country is None:
            where = query.country or "an empty country"
            self.warnings.append(f"'{query.keywords}': Indeed has no site for {where}")
            return []
        kwargs: dict[str, Any] = {
            "site_name": self.sites,
            "search_term": query.keywords,
            "location": query.location,
            "results_wanted": limit,
            "country_indeed": country,
            "description_format": "markdown",
            "verbose": 0,
            "fetch_description": "linkedin" in self.sites,  # LinkedIn lists no description otherwise
        }
        if self.max_age_days > 0:
            kwargs["hours_old"] = self.max_age_days * 24
        try:
            frame = await asyncio.to_thread(self.scrape, **kwargs)
        except Exception as error:  # the library raises plain exceptions for blocks and layout changes
            raise SourceError(f"jobspy {','.join(self.sites)}: {error}") from error
        rows: list[dict[str, Any]] = frame.to_dict("records") if hasattr(frame, "to_dict") else list(frame)
        jobs = [job for job in (row_to_job(row) for row in rows) if job is not None]
        return jobs[:limit]
