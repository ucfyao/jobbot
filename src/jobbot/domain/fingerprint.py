"""Cross-platform identity of a posting: the same job seen on LinkedIn and SEEK gets one fingerprint."""

from __future__ import annotations

import hashlib
import re

_COMPANY_SUFFIXES = re.compile(
    r"\b(pty\.?\s*ltd\.?|pty|ltd\.?|limited|inc\.?|incorporated|llc|corp\.?|corporation|co\.?|plc|gmbh|"
    r"australia|au|anz|group|holdings)\b",
)
_NON_WORD = re.compile(r"[^a-z0-9]+")
_BRACKETS = re.compile(r"\([^)]*\)|\[[^\]]*\]")


def _squash(text: str) -> str:
    return _NON_WORD.sub(" ", text.lower()).strip()


def normalize_company(company: str) -> str:
    """Drop bracketed notes and legal or regional suffixes: "Amazon Web Services (AWS)" -> "amazon web
    services"."""
    name = _squash(_BRACKETS.sub(" ", company))
    name = _COMPANY_SUFFIXES.sub(" ", name)
    return " ".join(name.split())


def normalize_title(title: str) -> str:
    """Drop bracketed notes and location tails such as "(Hybrid)" or " - Sydney"; keep seniority words."""
    cleaned = _BRACKETS.sub(" ", title)
    cleaned = re.split(r"\s[-–|]\s", cleaned, maxsplit=1)[0]
    return " ".join(_squash(cleaned).split())


_REGION_WORDS = re.compile(
    r"\b(new south wales|victoria|queensland|western australia|south australia|tasmania|"
    r"australian capital territory|northern territory|nsw|vic|qld|wa|sa|tas|act|nt|australia|aus|au|"
    r"cbd|metro|area|greater|region|hybrid|remote|on site|onsite)\b",
)


def normalize_location(location: str) -> str:
    """The city only: "Sydney, NSW, Australia", "AU - Sydney" and "Greater Sydney Area" -> "sydney"."""
    first = _squash(location.split(",", 1)[0])
    city = " ".join(_REGION_WORDS.sub(" ", first).split())
    return city or first


def fingerprint(company: str, title: str, location: str = "") -> str:
    key = "|".join((normalize_company(company), normalize_title(title), normalize_location(location)))
    return hashlib.sha1(key.encode()).hexdigest()[:16]
