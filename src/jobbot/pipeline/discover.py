"""discover: run every source for every query, drop what is excluded, store the rest.

Every posting goes through the filters (excluded titles, companies and description terms; the
location accept/reject patterns). Companies already decided on (applied, dropped, gated out) are skipped.
Deduplication is by fingerprint (company + title + city): the same job found on LinkedIn and
Greenhouse is one job with two sources. A failing source is reported and the others keep going.
"""

from __future__ import annotations

import logging
import sqlite3
from dataclasses import dataclass, field

from jobbot.db import repo
from jobbot.domain.ats import initial_ats
from jobbot.domain.models import RawJob
from jobbot.pipeline import progress
from jobbot.settings import SearchSettings
from jobbot.sources.base import Source, SourceError
from jobbot.sources.common import exclusion_reason, location_ok

log = logging.getLogger(__name__)


@dataclass
class SourceReport:
    name: str
    found: int = 0
    new: int = 0
    known: int = 0
    excluded: int = 0
    skipped_company: int = 0
    errors: list[str] = field(default_factory=list)


@dataclass
class DiscoverReport:
    sources: list[SourceReport] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    @property
    def new(self) -> int:
        return sum(source.new for source in self.sources)


def company_known(conn: sqlite3.Connection, company: str) -> bool:
    return repo.company_decision(conn, company) is not None


def _drain(source: Source) -> list[str]:
    warnings = getattr(source, "warnings", None)
    if not isinstance(warnings, list):
        return []
    drained = list(warnings)
    warnings.clear()
    return drained


def store(
    conn: sqlite3.Connection,
    raw: RawJob,
    search: SearchSettings,
    report: SourceReport,
    query: str | None = None,
) -> None:
    report.found += 1
    if exclusion_reason(raw.title, raw.company, raw.description, search) or not location_ok(
        raw.location, search.location_filter()
    ):
        report.excluded += 1
        return
    if company_known(conn, raw.company):
        report.skipped_company += 1
        return
    _, created = repo.add_discovered(conn, raw, ats=initial_ats(raw), query=query)
    if created:
        report.new += 1
    else:
        report.known += 1


async def discover(conn: sqlite3.Connection, sources: list[Source], search: SearchSettings) -> DiscoverReport:
    report = DiscoverReport()
    progress.expect("discover", len(sources) * len(search.searches()))
    for source in sources:
        source_report = SourceReport(source.name)
        report.sources.append(source_report)
        for query in search.searches():
            found_before, new_before = source_report.found, source_report.new
            try:
                found = await source.search(query, limit=search.max_per_query)
            except SourceError as error:
                source_report.errors.append(f"'{query.keywords}': {error}")
                log.warning("%s failed for %r: %s", source.name, query.keywords, error)
                progress.item("discover", "error", f"'{query.keywords}': {error}", label=source.name)
                continue
            finally:
                warnings = _drain(source)
                source_report.errors += warnings
            for raw in found:
                store(conn, raw, search, source_report, query.keywords)
            progress.item(
                "discover",
                "warn" if warnings else "ok",
                f"'{query.keywords}': {source_report.found - found_before} found,"
                f" {source_report.new - new_before} new",
                label=source.name,
            )
    return report
