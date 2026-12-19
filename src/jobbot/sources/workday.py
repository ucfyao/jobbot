"""Workday career sites through their public CXS JSON API (from ApplyPilot discovery/workday.py).

- list:   POST {base}/wday/cxs/{tenant}/{site}/jobs   {"searchText", "limit", "offset", "appliedFacets"}
- detail: GET  {base}/wday/cxs/{tenant}/{site}{externalPath}
"""

from __future__ import annotations

from jobbot.domain.models import Platform, RawJob
from jobbot.settings import LocationFilters, SearchQuery, WorkdayTenant
from jobbot.sources.base import SourceError
from jobbot.sources.common import Http, html_to_text, location_ok, parse_time

PAGE_SIZE = 20
MAX_PAGES = 10


def cxs_url(tenant: WorkdayTenant, path: str = "/jobs") -> str:
    return f"{tenant.base_url}/wday/cxs/{tenant.tenant}/{tenant.site}{path}"


def workday_job(tenant: WorkdayTenant, external_path: str, detail: dict) -> RawJob:
    info = detail.get("jobPostingInfo") or {}
    url = info.get("externalUrl") or f"{tenant.base_url}/{tenant.site}{external_path}"
    remote = (info.get("remoteType") or "").lower()
    return RawJob(
        source="workday",
        source_id=info.get("jobReqId") or external_path,
        platform=Platform.WORKDAY,
        url=url,
        apply_url=url,
        title=info.get("title", "").strip(),
        company=tenant.name,
        location=info.get("location", ""),
        description=html_to_text(info.get("jobDescription")),
        work_mode="remote" if "remote" in remote else (remote or None),
        posted_at=parse_time(info.get("startDate")),
        extra={"tenant": tenant.tenant, "time_type": info.get("timeType")},
    )


class WorkdaySource:
    name = "workday"

    def __init__(
        self,
        http: Http,
        tenants: list[WorkdayTenant],
        *,
        locations: LocationFilters | None = None,
        gap: tuple[float, float] = (0.5, 1.5),
    ) -> None:
        self.http = http
        self.tenants = tenants
        self.locations = locations or LocationFilters()
        self.gap = gap
        self.warnings: list[str] = []

    async def _postings(self, tenant: WorkdayTenant, query: SearchQuery) -> list[dict]:
        postings: list[dict] = []
        for page in range(MAX_PAGES):
            body = {
                "appliedFacets": {},
                "limit": PAGE_SIZE,
                "offset": page * PAGE_SIZE,
                "searchText": query.keywords,
            }
            data = await self.http.post_json(cxs_url(tenant), body)
            batch = data.get("jobPostings") or []
            known = {posting.get("externalPath") for posting in postings}
            postings += [posting for posting in batch if posting.get("externalPath") not in known]
            if not batch or len(postings) >= (data.get("total") or 0):
                break
        return postings

    async def search(self, query: SearchQuery, *, limit: int) -> list[RawJob]:
        jobs: list[RawJob] = []
        failures = 0
        for tenant in self.tenants:
            try:
                postings = await self._postings(tenant, query)
            except (SourceError, ValueError) as error:
                failures += 1
                self.warnings.append(f"workday '{tenant.name}': {error}")
                continue
            for posting in postings:
                if len(jobs) >= limit:
                    return jobs
                path = posting.get("externalPath", "")
                # ApplyPilot filters on the list's location text before asking for details
                if not path or not location_ok(posting.get("locationsText", ""), self.locations):
                    continue
                try:
                    detail = await self.http.get_json(cxs_url(tenant, path))
                except (SourceError, ValueError) as error:
                    self.warnings.append(f"workday '{tenant.name}' {path}: {error}")
                    continue
                jobs.append(workday_job(tenant, path, detail))
                await self.http.pause(*self.gap)
        if self.tenants and failures == len(self.tenants):
            raise SourceError("every configured Workday site failed")
        return jobs
