"""Request and response models of the local dashboard API. The webapp's api/ layer mirrors these.

Routes (all under /api):
  GET  /jobs?status=&platform=&min_score=&q=&limit=   -> list[JobSummary]
  GET  /jobs/{job_id}                                 -> JobDetail
  GET  /review                                        -> list[ReviewItem]       (status = drafted)
  POST /review                                        -> list[JobSummary]       body: ReviewDecision
  GET  /queue                                         -> list[QueueItem]        (status = awaiting_submit)
  POST /queue/{application_id}                        -> JobSummary             body: SubmitDecision
  POST /applications/{application_id}/status          -> JobSummary             body: StatusChange
  POST /runs                                          -> RunStatus              body: RunRequest
  GET  /runs/{run_id}                                 -> RunStatus
  GET  /stats                                         -> Stats
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from jobbot.domain.models import Ats, Event, GhostRisk, Platform, Status


class JobSummary(BaseModel):
    job_id: int
    application_id: int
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
    discovered_at: datetime
    updated_at: datetime


class JobDetail(JobSummary):
    description: str
    reasons: list[str] = Field(default_factory=list)
    sources: list[str] = Field(default_factory=list)
    cv_url: str | None = None
    cover_url: str | None = None
    events: list[Event] = Field(default_factory=list)


class CitedLine(BaseModel):
    """One line of the tailored CV and the fact it came from."""

    text: str
    fact_id: str | None
    fact_text: str | None
    verified: bool


class ReviewItem(BaseModel):
    job: JobSummary
    cv_lines: list[CitedLine]
    cover_text: str | None = None


class ReviewDecision(BaseModel):
    application_ids: list[int]
    decision: Literal["ready", "skip", "redraft"]
    note: str = ""


class QueueItem(BaseModel):
    job: JobSummary
    applier: str
    fields: dict[str, str] = Field(default_factory=dict)
    screenshot_url: str | None = None
    summary: str = ""


class SubmitDecision(BaseModel):
    decision: Literal["submit", "decline", "manual"]
    note: str = ""


class StatusChange(BaseModel):
    status: Status
    note: str = ""


class RunRequest(BaseModel):
    stages: list[Literal["discover", "enrich", "score", "draft", "cover", "apply", "track"]]
    dry_run: bool = True


class RunStatus(BaseModel):
    run_id: str
    stages: list[str]
    state: Literal["queued", "running", "done", "failed"]
    progress: dict[str, int] = Field(default_factory=dict)
    message: str = ""
    started_at: datetime | None = None
    finished_at: datetime | None = None


class FunnelRow(BaseModel):
    key: str
    sent: int
    replied: int
    interview: int
    rate: float


class Stats(BaseModel):
    by_status: dict[Status, int]
    quota_today: dict[str, dict[str, int]]
    by_platform: list[FunnelRow] = Field(default_factory=list)
    by_ats: list[FunnelRow] = Field(default_factory=list)
    by_score_band: list[FunnelRow] = Field(default_factory=list)
    follow_ups: list[JobSummary] = Field(default_factory=list)
