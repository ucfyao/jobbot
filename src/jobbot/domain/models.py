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

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator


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


class CandidateProfile(BaseModel):
    """Who the person is (profile.yaml). Each fact may be empty while the person fills the file in;
    facts/readiness.py says which stages need it."""

    model_config = ConfigDict(extra="forbid")  # a misspelt name must not look saved

    first_name: Annotated[str, StringConstraints(strip_whitespace=True)] = Field(
        default="", description="Your given name or names, as on your ID."
    )
    last_name: Annotated[str, StringConstraints(strip_whitespace=True)] = Field(
        default="", description="Your family name or names, as on your ID."
    )
    email: str = Field(default="", description="The email on your CVs and forms.")
    phone_country_code: str = Field(
        default="",
        description="Your country code, with the +, such as +44. Many forms ask for it apart.",
    )
    phone: str = Field(
        default="", description="Your number without the country code and its leading 0, such as 7700 900123."
    )
    linkedin_url: str = Field(default="", description="Your LinkedIn profile, for your CV and for forms.")
    github_url: str = Field(default="", description="Your GitHub profile, for your CV and for forms.")
    website_url: str = Field(default="", description="Your own website, for your CV and for forms.")
    # Facts a posting's requirements may hinge on: given to scoring.
    work_rights: str = Field(
        default="",
        description=(
            "Your right to work, in your own words: citizen, or a visa with its type and end date. Left "
            "empty, a job closed to you may still score well, and forms that ask are left to you."
        ),
    )
    needs_sponsorship: str = Field(
        default="",
        description=(
            "Whether you need visa sponsorship: yes or no, in quotes. Left empty, forms that ask are left to"
            " you."
        ),
    )
    notice_period: str = Field(default="", description="How soon you can start, such as 2 weeks.")
    # Where the person lives. Street and postal code are only for forms (Workday, Breezy).
    street: str = Field(default="", description="Your street address. Only for forms that ask for it.")
    city: str = Field(
        default="",
        description=(
            "The city you live in, for your CV, for scoring and for forms. It is also searched in when Run… "
            "names no country."
        ),
    )
    region: str = Field(
        default="", description="The state, province or county you live in. Used like the city."
    )
    postal_code: str = Field(default="", description="Your postal code. Only for forms that ask for it.")
    country: str = Field(
        default="", description="The country you live in, by its English name. Used like the city."
    )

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
    def location(self) -> str:
        """Where the person lives, in one line: "Leeds, England, United Kingdom"."""
        return ", ".join(part.strip() for part in (self.city, self.region, self.country) if part.strip())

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
        """As a CV shows it: the code, a space, the number as the person wrote it."""
        return " ".join(part for part in (self.phone_country_code, self.phone) if part) if self.phone else ""
