"""Core data models shared by every layer.

These are the contract between sources, pipeline stages, appliers, the database and the server.
Change them only deliberately: every layer depends on them.
"""

from __future__ import annotations

import re
from datetime import datetime
from enum import StrEnum
from pathlib import Path
from typing import Annotated, Any

from pydantic import BaseModel, Field, StringConstraints, field_validator


class Platform(StrEnum):
    """Where a posting was found."""

    LINKEDIN = "linkedin"
    SEEK = "seek"
    INDEED = "indeed"
    GLASSDOOR = "glassdoor"
    GREENHOUSE = "greenhouse"
    LEVER = "lever"
    ASHBY = "ashby"
    WORKDAY = "workday"
    COMPANY_SITE = "company_site"
    EMAIL = "email"
    MANUAL = "manual"


class Ats(StrEnum):
    """How a posting is applied to: decides which applier handles it."""

    EASY_APPLY = "easy_apply"
    GREENHOUSE = "greenhouse"
    LEVER = "lever"
    ASHBY = "ashby"
    WORKABLE = "workable"
    SMARTRECRUITERS = "smartrecruiters"
    TEAMTAILOR = "teamtailor"
    BAMBOOHR = "bamboohr"
    WORKDAY = "workday"
    SEEK = "seek"
    INDEED = "indeed"
    EMAIL = "email"
    OTHER = "other"
    UNKNOWN = "unknown"


class Status(StrEnum):
    """Where one application stands. Transitions are defined in domain/state.py; docs/states.md explains
    each. A status changes only when a step is done for good or the person decides: a try that failed, a
    form being filled or a send waiting for its confirmation is not a status."""

    DISCOVERED = "discovered"
    SCORED = "scored"
    GATED_OUT = "gated_out"
    DRAFTED = "drafted"
    READY = "ready"
    SUBMITTED = "submitted"
    SKIPPED = "skipped"
    REPLIED = "replied"
    INTERVIEW = "interview"
    REJECTED = "rejected"
    OFFER = "offer"
    GHOSTED = "ghosted"


class Actor(StrEnum):
    SYSTEM = "system"
    HUMAN = "human"
    AGENT = "agent"


class GhostRisk(StrEnum):
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"


class BlockReason(StrEnum):
    """Why an applier stopped before a form was ready to send."""

    CAPTCHA = "captcha"
    LOGIN = "login"
    CLOSED = "closed"
    BROKEN_PAGE = "broken_page"
    MISSING_INFO = "missing_info"
    SENSITIVE = "sensitive"
    STUCK = "stuck"
    QUOTA = "quota"
    MANUAL_ONLY = "manual_only"
    OTHER = "other"


# ── Jobs ─────────────────────────────────────────────────────────────────────


class RawJob(BaseModel):
    """What a source returns. Not yet deduplicated or stored."""

    source: str
    source_id: str
    platform: Platform
    url: str
    title: str
    company: str
    location: str = ""
    description: str = ""
    apply_url: str | None = None
    salary: str | None = None
    work_mode: str | None = None
    posted_at: datetime | None = None
    extra: dict[str, Any] = Field(default_factory=dict)


class Job(BaseModel):
    id: int
    fingerprint: str
    platform: Platform
    url: str
    title: str
    company: str
    location: str = ""
    description: str = ""
    apply_url: str | None = None
    ats: Ats = Ats.UNKNOWN
    salary: str | None = None
    work_mode: str | None = None
    posted_at: datetime | None = None
    discovered_at: datetime
    enriched_at: datetime | None = None
    closed_at: datetime | None = None


class Evaluation(BaseModel):
    job_id: int
    score: int = Field(ge=0, le=100)
    ghost_risk: GhostRisk
    reasons: list[str] = Field(default_factory=list)
    master: str = ""  # the master CV chosen as the base for tailoring
    provider: str
    prompt_version: str
    created_at: datetime | None = None


class Application(BaseModel):
    id: int
    job_id: int
    status: Status
    cv_path: Path | None = None
    cover_path: Path | None = None
    risk_flags: list[str] = Field(default_factory=list)
    submitted_at: datetime | None = None
    outcome: str | None = None
    round: str | None = None  # the interview round, while it is an interview (and after, for an undo)
    confirmed: bool = True  # sent, and the page, an email or the person confirmed it went
    filling_since: datetime | None = None  # jobbot opened its form then; cleared once that try is over
    created_at: datetime
    updated_at: datetime


class Event(BaseModel):
    id: int
    application_id: int
    from_status: Status | None
    to_status: Status
    actor: Actor
    note: str = ""
    created_at: datetime


class Note(BaseModel):
    id: int
    application_id: int
    text: str
    created_at: datetime


class ApplyRun(BaseModel):
    id: int | None = None
    application_id: int
    applier: str
    result: str  # filled | submitted | blocked | failed | dry_run
    reason: str = ""
    steps: int = 0
    trace_dir: Path | None = None
    screenshot: Path | None = None
    created_at: datetime | None = None


# ── Candidate profile ────────────────────────────────────────────────────────


class Address(BaseModel):
    """Where the person lives, for forms that ask (Workday, Breezy). All optional."""

    street: str = ""
    city: str = ""
    region: str = ""  # state / province / county
    postal_code: str = ""
    country: str = ""


class Personal(BaseModel):
    # Each may be empty while the person fills the file in; facts/readiness.py says which stages need it.
    first_name: Annotated[str, StringConstraints(strip_whitespace=True)] = ""
    last_name: Annotated[str, StringConstraints(strip_whitespace=True)] = ""
    email: str = ""
    phone_country_code: str = ""  # "+44", "+1", "+81"
    phone: str = ""  # the number without the country code
    location: str = ""  # where the person lives, free text
    linkedin_url: str = ""
    github_url: str = ""
    website_url: str = ""
    address: Address = Field(default_factory=Address)

    @field_validator("phone_country_code")
    @classmethod
    def _code(cls, value: str) -> str:
        value = value.strip()
        if value and not re.fullmatch(r"\+\d{1,3}", value):
            raise ValueError('phone_country_code is a + and 1 to 3 digits, e.g. "+44"')
        return value

    @field_validator("phone")
    @classmethod
    def _number(cls, value: str) -> str:
        value = value.strip()
        if value.startswith("+"):
            raise ValueError("write the country code in phone_country_code, and the number here without it")
        if re.search(r"[^\d\s\-().]", value):
            raise ValueError("a phone number holds digits, spaces, dashes and brackets only")
        return value

    @property
    def full_name(self) -> str:
        """First name, then last name: how English CVs and forms write a name in one field."""
        return " ".join(part for part in (self.first_name, self.last_name) if part)

    @property
    def phone_digits(self) -> str:
        """The number without its country code, digits only: for a form that asks for the code apart."""
        return re.sub(r"\D", "", self.phone)

    @property
    def phone_international(self) -> str:
        """The code and the number with no spaces ("+447700900123"): for a form with one phone field."""
        return f"{self.phone_country_code}{self.phone_digits}" if self.phone_digits else ""

    @property
    def phone_display(self) -> str:
        """As the CV header shows it: the code, a space, the number as the person wrote it."""
        return " ".join(part for part in (self.phone_country_code, self.phone) if part) if self.phone else ""


class ResumeFacts(BaseModel):
    """What a tailored CV must keep as it is."""

    preserved_companies: list[str] = Field(default_factory=list)
    preserved_projects: list[str] = Field(default_factory=list)
    preserved_school: str = ""
    real_metrics: list[str] = Field(default_factory=list)


class CandidateProfile(BaseModel):
    personal: Personal = Field(default_factory=Personal)
    # Facts a posting's requirements may hinge on (work rights, notice period, salary...): given to scoring.
    work_authorization: dict[str, str] = Field(default_factory=dict)
    availability: dict[str, str] = Field(default_factory=dict)
    education_level: str = ""
    # The only skills a tailored CV may list, by category.
    skills_boundary: dict[str, list[str]] = Field(default_factory=dict)
    resume_facts: ResumeFacts = Field(default_factory=ResumeFacts)
