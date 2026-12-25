"""Reading a CV the person already has: its contact details, and all of it as a master CV.

One model call. Nothing is saved here and nothing is cached: the dashboard writes the result through the
config, like anything else the person enters. Work rights, notice period and salary are never read from a
CV; the person states them.
"""

from __future__ import annotations

import re

from pydantic import BaseModel, ValidationError

from jobbot.domain.models import CandidateProfile
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError

CALL = "read_your_cv"
MAX_BYTES = 10 * 1024 * 1024


class Contact(BaseModel):
    """As written on the CV; "" for what it does not say."""

    first_name: str
    last_name: str
    email: str
    phone_country_code: str
    phone: str
    city: str
    region: str
    country: str
    linkedin_url: str
    github_url: str
    website_url: str


class ImportedCV(BaseModel):
    role: str  # the kind of job it is written for, in a few words
    contact: Contact
    markdown: str  # the whole CV, as a master CV


async def read_cv(llm: LLM, *, pdf: bytes | None = None, text: str = "") -> ImportedCV:
    prompt = "The CV is the attached PDF." if pdf is not None else f"<cv>\n{text.strip()}\n</cv>"
    system = prompts.load("import_cv").render()
    found = await llm.complete(CALL, prompt, ImportedCV, system=system, use_cache=False, pdf=pdf)
    if not found.markdown.strip():
        raise ProviderError("no CV was found in it")
    return found


# Where a user name leads, for a CV that gives only that beside an icon.
_SITES = {"linkedin_url": ("linkedin", "linkedin.com/in/"), "github_url": ("github", "github.com/")}


def _address(key: str, value: str) -> str:
    """The address behind a bare user name ("@robin", "in/robin"); "" for a link that only says "GitHub"."""
    if key not in _SITES:
        return value
    site, home = _SITES[key]
    name = re.sub(r"^/?in/", "", value).strip("/").removeprefix("@")
    if name.lower() == site:
        return ""
    return home + name if re.fullmatch(r"[\w-]+", name) else value


def contact_values(contact: Contact) -> dict[str, str]:
    """The details the profile takes; one it would refuse (a phone with letters) is left out alone."""
    values: dict[str, str] = {}
    for key, value in contact.model_dump().items():
        value = _address(key, value.strip())
        if not value:
            continue
        try:
            CandidateProfile.model_validate({key: value})
        except ValidationError:
            continue
        values[key] = value
    return values


def free_name(role: str, taken: set[str]) -> str:
    """The file name for a new master CV: "main" for the first, then its role, numbered when taken."""
    if not taken:
        return "main"
    base = re.sub(r"[^a-z0-9]+", "-", role.lower())[:40].strip("-") or "cv"
    name, n = base, 2
    while name in taken:
        name, n = f"{base}-{n}", n + 1
    return name
