"""Postings added by hand (`jobbot add`): from email, referrals, social media.

A link on a platform jobbot can read (LinkedIn, Greenhouse, Lever, Ashby, Workday) is fetched in full.
Any other link, or a pasted JD, needs a title and company from you; enrich fills in the rest.
"""

from __future__ import annotations

import hashlib
import re
from urllib.parse import urlparse

from jobbot.domain.models import Platform, RawJob
from jobbot.settings import Board, WorkdayTenant
from jobbot.sources.ats_boards import (
    ASHBY_URL,
    GREENHOUSE_URL,
    LEVER_URL,
    ashby_job,
    greenhouse_job,
    lever_job,
)
from jobbot.sources.base import SourceError
from jobbot.sources.common import Http
from jobbot.sources.linkedin import LinkedInSource
from jobbot.sources.workday import cxs_url, workday_job


class NeedsDetails(ValueError):
    """The link cannot be read automatically: a title and company are required."""


def _host(url: str) -> str:
    return (urlparse(url).hostname or "").lower()


async def fetch_url(http: Http, url: str) -> RawJob | None:
    """The full posting behind a known platform's link; None when the platform is not one jobbot reads."""
    host, path = _host(url), urlparse(url).path
    if host.endswith("linkedin.com") and (match := re.search(r"/jobs/view/(?:[^/]*?-)?(\d{6,})", path)):
        job = await LinkedInSource(http).posting(match.group(1))
        return job.model_copy(update={"source": "manual"})
    if host.endswith("greenhouse.io") and (match := re.search(r"^/([^/]+)/jobs/(\d+)", path)):
        board = Board(slug=match.group(1))
        item = await http.get_json(f"{GREENHOUSE_URL.format(slug=board.slug)}/{match.group(2)}")
        return greenhouse_job(board, item).model_copy(update={"source": "manual"})
    if host == "jobs.lever.co" and (match := re.search(r"^/([^/]+)/([0-9a-f-]{36})", path)):
        board = Board(slug=match.group(1))
        item = await http.get_json(f"{LEVER_URL.format(slug=board.slug)}/{match.group(2)}")
        return lever_job(board, item).model_copy(update={"source": "manual"})
    if host == "jobs.ashbyhq.com" and (match := re.search(r"^/([^/]+)/([0-9a-f-]{36})", path)):
        board = Board(slug=match.group(1))
        data = await http.get_json(ASHBY_URL.format(slug=board.slug))
        item = next((job for job in data.get("jobs", []) if job.get("id") == match.group(2)), None)
        if item is None:
            raise SourceError(f"{url} is not on the {board.slug} Ashby board (closed?)")
        return ashby_job(board, item).model_copy(update={"source": "manual"})
    if (match := re.match(r"^([^.]+)\.(wd\d+)\.myworkdayjobs\.com$", host)) and "/job/" in path:
        site, _, rest = path.strip("/").partition("/")
        site = site if not re.fullmatch(r"[a-z]{2}-[A-Z]{2}", site) else rest.partition("/")[0]
        external = path[path.index("/job/") :]
        tenant = WorkdayTenant(
            name=match.group(1).title(), tenant=match.group(1), site=site, host=match.group(2)
        )
        return workday_job(tenant, external, await http.get_json(cxs_url(tenant, external))).model_copy(
            update={"source": "manual"}
        )
    return None


def from_details(
    *, url: str | None, title: str, company: str, location: str = "", description: str = ""
) -> RawJob:
    if not (title.strip() and company.strip()):
        raise NeedsDetails("give --title and --company for a link jobbot cannot read, or for a pasted JD")
    key = url or description or f"{company}|{title}"
    return RawJob(
        source="manual",
        source_id=hashlib.sha1(key.encode()).hexdigest()[:16],
        platform=Platform.MANUAL,
        url=url or "",
        apply_url=url,
        title=title.strip(),
        company=company.strip(),
        location=location.strip(),
        description=description.strip(),
    )
