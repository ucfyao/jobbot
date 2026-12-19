"""Request and response models of the local dashboard API. webapp/src/api/types.ts mirrors these.

Routes (all under /api):
  GET  /status                              -> Overview
  GET  /jobs?status=&platform=&min_score=&q=&page=&page_size=&sort=   -> JobPage
  GET  /jobs/{application_id}               -> JobDetail
  GET  /applications/{id}/cv | /cover       -> the PDF
  POST /review                              -> list[Moved]      body: ReviewDecision
  POST /applications/{id}/outcome           -> Moved            body: OutcomeChange
  GET  /task                                -> TaskState | null  (the one background run, with its decisions)
  POST /runs                                -> TaskState        body: RunRequest
  POST /apply                               -> TaskState        body: ApplyRequest
  POST /decisions/{id}                      -> TaskState        body: DecisionAnswer
  GET  /decisions/{id}/screenshot           -> the PNG
  GET  /stats?days=                         -> StatsView
  GET  /brief                               -> Brief
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from jobbot.domain.models import Ats, Event, GhostRisk, Platform, Status


class JobSummary(BaseModel):
    application_id: int
    job_id: int
    company: str
    title: str
    location: str
    platform: Platform
    ats: Ats
    status: Status
    score: int | None = None
    ghost_risk: GhostRisk | None = None
    risk_flags: list[str] = Field(default_factory=list)
    url: str
    apply_url: str | None = None
    closed: bool = False
    discovered_at: datetime
    updated_at: datetime


class JobPage(BaseModel):
    items: list[JobSummary]
    total: int
    page: int
    page_size: int


class JobDetail(JobSummary):
    description: str
    salary: str | None = None
    reasons: list[str] = Field(default_factory=list)
    master: str = ""
    has_cv: bool = False
    has_cover: bool = False
    cover_text: str | None = None
    outcome: str | None = None
    events: list[Event] = Field(default_factory=list)


class Overview(BaseModel):
    by_status: dict[str, int]
    calls_today: dict[str, int]
    caps: dict[str, int]
    limit_hit: bool


class ReviewDecision(BaseModel):
    application_ids: list[int]
    decision: Literal["ready", "skip"]


class OutcomeChange(BaseModel):
    outcome: Literal["submitted", "replied", "interview", "rejected", "offer"]
    note: str = ""


class Moved(BaseModel):
    application_id: int
    status: Status | None = None
    error: str | None = None


class RunRequest(BaseModel):
    stages: list[str] = Field(default_factory=list)  # empty: the default stages


class ApplyRequest(BaseModel):
    dry_run: bool = True
    limit: int = Field(default=5, ge=1, le=50)


class Decision(BaseModel):
    """Something the running apply waits on the person for."""

    id: int
    kind: Literal["send", "manual"]
    summary: str = ""
    fields: dict[str, str] = Field(default_factory=dict)
    has_screenshot: bool = False
    question: str = ""


class DecisionAnswer(BaseModel):
    answer: Literal["send", "decline", "continue", "later", "skip"]


class TaskState(BaseModel):
    kind: Literal["run", "apply"]
    label: str
    running: bool
    lines: list[str] = Field(default_factory=list)
    error: str | None = None
    decisions: list[Decision] = Field(default_factory=list)
    started_at: datetime
    finished_at: datetime | None = None


class Rate(BaseModel):
    key: str
    sent: int
    answered: int
    interviews: int


class StatsView(BaseModel):
    funnel: dict[str, int]
    total: Rate
    by: dict[str, list[Rate]]


class Brief(BaseModel):
    text: str | None


# ── Settings ─────────────────────────────────────────────────────────────────


class ConfigFileInfo(BaseModel):
    name: str  # path under the config directory, e.g. "settings.yaml" or "masters/java.md"
    kind: Literal["yaml", "markdown"]
    exists: bool


class ConfigView(BaseModel):
    files: list[ConfigFileInfo]
    # The values in effect (defaults filled in), for the forms; None when the file does not load.
    settings: dict | None
    employers: dict | None
    sites: dict | None
    problems: list[str]  # files that do not load, and masters that disagree with the profile


class ConfigText(BaseModel):
    name: str
    kind: Literal["yaml", "markdown"]
    text: str


class ConfigSave(BaseModel):
    name: str
    text: str


class SectionSave(BaseModel):
    name: Literal["settings.yaml", "employers.yaml", "sites.yaml"]
    key: str
    value: Any


class ConfigSaved(BaseModel):
    name: str
    warnings: list[str] = Field(default_factory=list)
