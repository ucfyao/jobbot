"""Core data models shared by every layer.

These are the contract between sources, pipeline stages, appliers, the database and the server.
Change them only deliberately: every layer depends on them.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field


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
    """Lifecycle of one application. Transitions are defined in domain/state.py."""

    DISCOVERED = "discovered"
    SCORED = "scored"
    GATED_OUT = "gated_out"
    DRAFTED = "drafted"
    READY = "ready"
    FILLING = "filling"
    AWAITING_SUBMIT = "awaiting_submit"
    SUBMITTED = "submitted"
    SKIPPED = "skipped"
    BLOCKED = "blocked"
    NEEDS_MANUAL = "needs_manual"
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
    fact_ids: list[str] = Field(default_factory=list)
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


class ApplyRun(BaseModel):
    application_id: int
    applier: str
    result: str  # filled | submitted | blocked | failed | dry_run
    reason: str = ""
    steps: int = 0
    trace_dir: Path | None = None
    screenshot: Path | None = None
    created_at: datetime | None = None


# ── Facts (the only source of truth for what a CV or answer may claim) ───────


class Profile(BaseModel):
    name: str
    email: str
    phone: str = ""
    location: str = ""
    links: dict[str, str] = Field(default_factory=dict)
    work_rights: str = ""


class FactItem(BaseModel):
    """One claimable statement, e.g. a CV bullet. `id` is stable and cited by drafts."""

    id: str
    text: str
    skills: list[str] = Field(default_factory=list)
    metrics: list[str] = Field(default_factory=list)


class Experience(BaseModel):
    id: str
    company: str
    title: str
    start: str
    end: str = "present"
    location: str = ""
    items: list[FactItem] = Field(default_factory=list)


class Project(BaseModel):
    id: str
    name: str
    url: str = ""
    items: list[FactItem] = Field(default_factory=list)


class Education(BaseModel):
    id: str
    school: str
    degree: str
    start: str = ""
    end: str = ""


class FactBank(BaseModel):
    profile: Profile
    summary_options: list[FactItem] = Field(default_factory=list)
    experiences: list[Experience] = Field(default_factory=list)
    projects: list[Project] = Field(default_factory=list)
    education: list[Education] = Field(default_factory=list)
    skills: dict[str, list[str]] = Field(default_factory=dict)
