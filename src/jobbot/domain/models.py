"""Core data models shared by every layer.

These are the contract between sources, pipeline stages, appliers, the database and the server.
Change them only deliberately: every layer depends on them.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from pathlib import Path
from typing import Annotated, Any

from pydantic import BaseModel, Field, StringConstraints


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


class Personal(BaseModel):
    # May be empty while the person fills the file in; facts/readiness.py says which stages need it.
    full_name: Annotated[str, StringConstraints(strip_whitespace=True)] = ""
    email: str = ""
    phone: str = ""
    location: str = ""
    linkedin_url: str = ""
    github_url: str = ""
    website_url: str = ""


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
