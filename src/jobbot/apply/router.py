"""Which applier takes a job.

The domains in `submit.by_hand_sites` go to the person. Email jobs get a draft. LinkedIn jobs
without an employer link, and Easy Apply ones, go through the signed-in LinkedIn page. Every other form
(Greenhouse, Lever, Workday, any site) is for the agent applier, built in step 7: until then, the person.
"""

from __future__ import annotations

from enum import StrEnum
from urllib.parse import urlparse

from jobbot.apply.email import address
from jobbot.domain.models import Ats, Job, Platform


class Route(StrEnum):
    EASY_APPLY = "easy_apply"
    EMAIL = "email"
    AGENT = "agent"
    MANUAL = "manual"


def _host(url: str) -> str:
    return (urlparse(url).hostname or "").lower()


def _listed(url: str, domains: list[str]) -> bool:
    host = _host(url)
    return any(host == d.lower() or host.endswith("." + d.lower()) for d in domains)


def route(job: Job, by_hand: list[str]) -> Route:
    """`by_hand`: the domains the person applies on themselves (submit.by_hand_sites)."""
    target = job.apply_url or job.url
    if not target or _listed(target, by_hand):  # no link: nothing to open
        return Route.MANUAL
    if job.ats == Ats.EMAIL or address(job):
        return Route.EMAIL
    if job.ats == Ats.EASY_APPLY or (job.platform == Platform.LINKEDIN and not job.apply_url):
        return Route.EASY_APPLY
    return Route.AGENT
