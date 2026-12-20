"""Which applier takes a job.

sites.yaml `blocked` / `manual_only` domains go to the person. Email jobs get a draft. LinkedIn jobs
without an employer link, and Easy Apply ones, go through the signed-in LinkedIn page. Every other form
(Greenhouse, Lever, Workday, any site) is for the agent applier, built in step 7: until then, the person.
"""

from __future__ import annotations

from enum import StrEnum
from pathlib import Path
from urllib.parse import urlparse

from pydantic import BaseModel, Field

from jobbot.apply.email import address
from jobbot.domain.models import Ats, Job, Platform
from jobbot.settings import load_yaml


class Route(StrEnum):
    EASY_APPLY = "easy_apply"
    EMAIL = "email"
    AGENT = "agent"
    MANUAL = "manual"


class Sites(BaseModel):
    blocked: list[str] = Field(default_factory=list)
    manual_only: list[str] = Field(default_factory=list)
    blocked_sso: list[str] = Field(default_factory=list)

    @classmethod
    def load(cls, path: Path) -> Sites:
        data = load_yaml(path) if path.is_file() else {}

        def domains(key: str) -> list[str]:
            section = data.get(key)
            return list(section.get("domains") or []) if isinstance(section, dict) else []

        return cls(
            blocked=domains("blocked"),
            manual_only=domains("manual_only"),
            blocked_sso=data.get("blocked_sso") or [],
        )


def _host(url: str) -> str:
    return (urlparse(url).hostname or "").lower()


def _listed(url: str, domains: list[str]) -> bool:
    host = _host(url)
    return any(host == d.lower() or host.endswith("." + d.lower()) for d in domains)


def route(job: Job, sites: Sites) -> Route:
    target = job.apply_url or job.url
    if not target or _listed(target, sites.blocked + sites.manual_only):  # no link: nothing to open
        return Route.MANUAL
    if job.ats == Ats.EMAIL or address(job):
        return Route.EMAIL
    if job.ats == Ats.EASY_APPLY or (job.platform == Platform.LINKEDIN and not job.apply_url):
        return Route.EASY_APPLY
    return Route.AGENT
