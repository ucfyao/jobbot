"""Which applicant tracking system an apply link belongs to, from its host and path."""

from __future__ import annotations

import re
from urllib.parse import urlparse

from jobbot.domain.models import Ats, Platform, RawJob

_HOSTS: list[tuple[str, Ats]] = [
    (r"(^|\.)greenhouse\.io$", Ats.GREENHOUSE),
    (r"(^|\.)lever\.co$", Ats.LEVER),
    (r"(^|\.)ashbyhq\.com$", Ats.ASHBY),
    (r"(^|\.)workable\.com$", Ats.WORKABLE),
    (r"(^|\.)smartrecruiters\.com$", Ats.SMARTRECRUITERS),
    (r"(^|\.)teamtailor\.com$", Ats.TEAMTAILOR),
    (r"(^|\.)bamboohr\.com$", Ats.BAMBOOHR),
    (r"(^|\.)myworkdayjobs\.com$|(^|\.)myworkdaysite\.com$", Ats.WORKDAY),
    (r"(^|\.)seek\.com\.au$", Ats.SEEK),
    (r"(^|\.)indeed\.com$", Ats.INDEED),
]

_PLATFORM_ATS = {
    Platform.GREENHOUSE: Ats.GREENHOUSE,
    Platform.LEVER: Ats.LEVER,
    Platform.ASHBY: Ats.ASHBY,
    Platform.WORKDAY: Ats.WORKDAY,
}


def detect_ats(url: str | None) -> Ats:
    if not url:
        return Ats.UNKNOWN
    if url.startswith("mailto:"):
        return Ats.EMAIL
    host = (urlparse(url).hostname or "").lower()
    if not host:
        return Ats.UNKNOWN
    # greenhouse boards embedded on a company domain keep the gh_jid parameter
    if "gh_jid=" in url:
        return Ats.GREENHOUSE
    for pattern, ats in _HOSTS:
        if re.search(pattern, host):
            return ats
    return Ats.OTHER


def initial_ats(raw: RawJob) -> Ats:
    """The best guess at discovery time. A LinkedIn external-apply job stays unknown: its page, read when
    applying, leads to the employer's site."""
    if raw.platform in _PLATFORM_ATS:
        return _PLATFORM_ATS[raw.platform]
    if raw.platform == Platform.LINKEDIN and raw.extra.get("easy_apply"):
        return Ats.EASY_APPLY  # v1: the guest page's apply button says so
    if raw.apply_url:
        return detect_ats(raw.apply_url)
    return Ats.UNKNOWN
