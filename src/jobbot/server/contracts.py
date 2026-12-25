"""Request and response models of the local dashboard API. webapp/src/api/types.ts mirrors these.

Routes (all under /api):
  GET  /status                              -> Overview
  GET  /jobs?status=&platform=&min_score=&q=&page=&page_size=&sort=   -> JobPage
  GET  /jobs/{application_id}               -> JobDetail
  GET  /states                              -> StatesView
  GET  /applications/{id}/cv | /cover       -> the PDF
  POST /review                              -> list[Moved]      body: ReviewDecision
  POST /applications/{id}/outcome           -> Moved            body: OutcomeChange
  POST /applications/{id}/undo              -> Moved            (takes back the news recorded last)
  GET  /task                                -> TaskState | null  (the one background run, with its decisions)
  POST /runs                                -> TaskState        body: RunRequest
  POST /task/stop                           -> TaskState
  GET  /cv/preview?name=                    -> the PDF          (a master CV, printed from its text)
  PATCH /config/values                      -> ConfigSaved      body: ValueSave
  POST /decisions/{id}                      -> TaskState        body: DecisionAnswer
  GET  /decisions/{id}/screenshot           -> the PNG
  GET  /stats?days=                         -> StatsView
  GET  /runs?before=&limit=                 -> list[RunSummary]  (the history, newest first)
  GET  /runs/{id}                           -> RunDetail
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

from jobbot.domain.models import Ats, Event, GhostRisk, Note, Platform, Status
from jobbot.server.config import FieldError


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
    waiting_for: list[str] = Field(default_factory=list)  # stages that would take it now
    last_note: str | None = None  # the newest thing the person wrote about it
    salary: str | None = None
    posted_at: datetime | None = None
    reasons: list[str] = Field(default_factory=list)  # of the score
    submitted_at: datetime | None = None
    round: str | None = None  # the interview round
    confirmed: bool = True  # sent, and that was confirmed (a page, an email or the person)
    filling: bool = False  # jobbot has its form open: nothing can be changed until it is done
    stuck: str | None = None  # ready, and jobbot could not fill its form last time: why
    moves: list[Status] = Field(default_factory=list)  # where the person may move it now
    decisions: list[str] = Field(default_factory=list)  # of state.DECISIONS, those it is open to now


class StatesView(BaseModel):
    """What the dashboard shows for each status, from domain/state.py: it keeps no copy."""

    words: dict[Status, str]
    lists: dict[str, list[Status]]  # the Applications page's lists, besides All
    rounds: dict[str, str]  # interview rounds, by id, in order


class JobPage(BaseModel):
    items: list[JobSummary]
    total: int
    page: int
    page_size: int


class GivenAnswer(BaseModel):
    question: str
    answer: str
    source: str  # rule (answers.yaml) | config (profile) | agent, model (worth checking) | cover | human


class ApplyTry(BaseModel):
    """One go at an application form: a dry run, a send, or where it stopped."""

    id: int
    created_at: datetime | None = None
    applier: str
    result: str  # dry_run | declined | submitted | unconfirmed | blocked | failed | skipped
    notes: str = ""  # what the applier said: its own notes on a filled form, or why it stopped
    steps: int = 0
    has_screenshot: bool = False
    answers: list[GivenAnswer] = Field(default_factory=list)


class JobDetail(JobSummary):
    description: str
    enriched: bool = False  # enrich has tried to read the posting
    master: str = ""
    has_cv: bool = False
    has_cover: bool = False
    cover_text: str | None = None
    cv_text: str | None = None  # what the CV PDF is printed from, as Markdown to edit
    outcome: str | None = None
    undo: Status | None = None  # where taking back its latest change leads, if it can be taken back
    can_edit: bool = False  # its CV and letter
    can_redraft: bool = False
    events: list[Event] = Field(default_factory=list)
    notes: list[Note] = Field(default_factory=list)  # newest first
    masters: list[str] = Field(default_factory=list)  # master CVs a redraft can start from
    tries: list[ApplyTry] = Field(default_factory=list)  # goes at the application form, newest first


class Stopped(BaseModel):
    program: str  # claude | codex, at its subscription limit
    until: datetime


class Overview(BaseModel):
    by_status: dict[str, int]
    calls_today: dict[str, int]
    caps: dict[str, int]
    stopped: list[Stopped]
    waiting: dict[str, int]  # applications waiting for each stage


class CvSave(BaseModel):
    text: str


class CoverSave(BaseModel):
    text: str


class RedraftRequest(BaseModel):
    master: str | None = None  # default: the master the CV came from
    requests: str = ""  # what to change, in the person's words


class NoteIn(BaseModel):
    text: str


class DescriptionSave(BaseModel):
    text: str


class ReviewDecision(BaseModel):
    application_ids: list[int]
    # ready: Apply; draft: Back to Matched; rescue: Apply anyway; not_sent: It was not sent (state.DECISIONS)
    decision: Literal["ready", "skip", "draft", "rescue", "not_sent"]


class BoardCard(BaseModel):
    application_id: int
    status: Status
    company: str
    title: str
    location: str | None = None
    days: int | None = None  # since it was sent
    last_note: str | None = None
    moves: list[str] = Field(default_factory=list)  # lanes it may go to


class BoardLane(BaseModel):
    id: str
    title: str
    cards: list[BoardCard]


class Board(BaseModel):
    lanes: list[BoardLane]


class LaneMove(BaseModel):
    lane: Literal["applied", "replied", "screening", "assessment", "interviews", "final", "offer", "closed"]


class OutcomeChange(BaseModel):
    outcome: Literal["submitted", "replied", "interview", "rejected", "offer"]
    note: str = ""


class Moved(BaseModel):
    application_id: int
    status: Status | None = None
    error: str | None = None


class RunRequest(BaseModel):
    stages: list[str] = Field(default_factory=list)  # empty: the default stages; `apply` may be one
    application_ids: list[int] | None = Field(default=None, min_length=1)  # only these
    dry_run: bool = True  # for `apply`: fill the forms, send nothing
    letters: bool = True  # for `apply`: write a missing cover letter first; false fills the form without it


class Decision(BaseModel):
    """Something the running apply waits on the person for."""

    id: int
    kind: Literal["send", "manual", "signin"]
    summary: str = ""
    fields: dict[str, str] = Field(default_factory=dict)
    sources: dict[str, str] = Field(default_factory=dict)  # by question, as in GivenAnswer
    has_screenshot: bool = False
    question: str = ""


class DecisionAnswer(BaseModel):
    answer: Literal["send", "decline", "continue", "later", "skip"]


class RunEvent(BaseModel):
    at: datetime
    stage: str
    kind: Literal["start", "item", "end"]
    result: Literal["ok", "skip", "warn", "error", "busy", "info"]
    text: str = ""
    application_id: int | None = None
    label: str = ""


class StageProgress(BaseModel):
    stage: str
    state: Literal["running", "done", "failed"]
    done: int
    total: int | None
    summary: str
    errors: list[str]
    seconds: float


class RunSummary(BaseModel):
    id: int
    kind: str
    label: str
    trigger: Literal["dashboard", "cli", "schedule"]
    started_at: datetime
    finished_at: datetime | None
    outcome: Literal["ok", "error", "stopped", "running", "interrupted"]
    summary: str
    error: str | None
    stages: list[StageProgress]


class RunDetail(RunSummary):
    events: list[RunEvent]


class TaskState(BaseModel):
    kind: Literal["run", "apply", "login", "mail"]
    label: str
    running: bool
    stopping: bool = False  # a stop was asked for; it ends as soon as it can
    error: str | None = None
    decisions: list[Decision] = Field(default_factory=list)
    started_at: datetime
    finished_at: datetime | None = None
    run_id: int | None = None
    summary: str = ""  # how the run ended, once the caller has set it
    stages: list[StageProgress] = Field(default_factory=list)
    events: list[RunEvent] = Field(default_factory=list)  # the latest 200
    current: RunEvent | None = None  # the item being worked on


class StatsReason(BaseModel):
    text: str
    count: int
    waiting: bool  # still in progress, not lost


class FunnelStep(BaseModel):
    key: str  # found | passed | drafted | approved | sent | answered | interview | offer
    label: str
    count: int
    reasons: list[StatsReason]  # why applications at the step before stopped there; top 3, then "other"


class WeekCount(BaseModel):
    week: str  # the Monday the ISO week starts
    found: int
    drafted: int
    sent: int
    answered: int


class BreakdownRow(BaseModel):
    key: str
    found: int
    passed: int
    sent: int
    answered: int
    interviews: int


class StatsView(BaseModel):
    days: int | None  # the range: jobs found in the last N days; None for all time
    funnel: list[FunnelStep]
    weekly: list[WeekCount]  # the last 12 ISO weeks, oldest first; ignores the range
    by: dict[str, list[BreakdownRow]]  # source | ats | score | master | location | work_mode | query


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
    profile: dict | None
    answers: dict | None
    indeed_available: bool | None = None  # None: no country set yet
    problems: list[str]  # files that do not load, and masters that disagree with the profile
    help: dict[str, str]  # what each setting is for: "settings.gate.match_threshold"
    recommended_models: dict[str, str]  # by stage: what Claude uses when none is set


class ConfigText(BaseModel):
    name: str
    kind: Literal["yaml", "markdown"]
    text: str
    problems: list[FieldError] = Field(default_factory=list)  # why it does not load, if it does not


class ConfigSave(BaseModel):
    name: str
    text: str
    confirmed: bool = False  # the person said yes to what a sensitive change does


class ConfigUndo(BaseModel):
    name: str
    confirmed: bool = False


class ValueSave(BaseModel):
    """The values a form changed ("gate.match_threshold": 73), saved together in one write."""

    name: Literal["settings.yaml", "employers.yaml", "profile.yaml", "answers.yaml"]
    values: dict[str, Any] = Field(min_length=1)
    confirmed: bool = False


class CvImported(BaseModel):
    """What a CV says, for the person to look at: nothing is saved yet."""

    name: str  # a free name for it among the master CVs
    contact: dict[str, str]  # profile.yaml keys, only those the CV gives
    markdown: str


class DraftRequest(BaseModel):
    name: Literal["preferences.md", "cover_template.md"]


class TextDraft(BaseModel):
    """A draft of one of the person's texts, for them to edit: nothing is saved yet."""

    text: str


class SearchSuggestion(BaseModel):
    """A search the person may add: nothing is saved yet."""

    title: str
    cv: str  # the CV that fits it best, by its file name in masters/; "" when none was named


class ConfigSaved(BaseModel):
    name: str
    warnings: list[str] = Field(default_factory=list)


# ── Adding a job, sign-ins, schedule ─────────────────────────────────────────


class AddJob(BaseModel):
    """A posting link, or a pasted description; title and company when jobbot cannot read the link."""

    url: str = ""
    text: str = ""
    title: str = ""
    company: str = ""
    location: str = ""


class Added(BaseModel):
    application_id: int | None
    created: bool
    title: str
    company: str
    note: str = ""  # a job already known: where it stands, e.g. "not a match, score 38; applies via ashby"


class Account(BaseModel):
    platform: str
    saved: bool  # a session file exists
    saved_at: datetime | None = None
    expires_at: datetime | None = None  # of the sign-in cookie, where jobbot knows which it is


class ScheduleView(BaseModel):
    supported: bool  # launchd (macOS); elsewhere a command to run once is shown
    installed: bool
    at: str | None = None  # HH:MM
    stages: list[str] = Field(default_factory=list)  # empty: the default run
    state: str = ""
    last_exit: str = ""
    logs: str
    guarded: list[str] = Field(default_factory=list)  # folders that need Full Disk Access
    python: str
    by_hand: str | None = None  # off macOS: what to run once (a crontab line, or a PowerShell command)
    by_hand_how: str | None = None  # how to run it
    default_stages: list[str]


class ScheduleRequest(BaseModel):
    at: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    stages: list[str] = Field(default_factory=list)


# ── Setup checklist ──────────────────────────────────────────────────────────


class SetupItem(BaseModel):
    id: Literal[
        "profile",
        "masters",
        "preferences",
        "searches",
        "first_run",
        "linkedin",
        "gmail",
        "schedule",
        "answers",
    ]
    done: bool
    optional: bool = False
    detail: str = ""  # why it is not done


class MissingItem(BaseModel):
    """A fact a stage needs that is not filled in (facts/readiness.py)."""

    stage: str
    key: str
    what: str
    label: str
    where: str
    why: str


class SetupView(BaseModel):
    errors: list[str]  # config that would make the next run fail
    items: list[SetupItem]
    missing: list[MissingItem] = Field(default_factory=list)  # per fact, for the Run dialog
    stage_needs: dict[str, list[str]] = Field(default_factory=dict)  # step -> the facts it needs (keys)


MailStage = Literal["applied", "replied", "interview", "offer", "rejected", "no_change"]


class MailAccount(BaseModel):
    client: bool  # an OAuth client has been given
    connected: bool  # and access was allowed
    email: str = ""


class MailItem(BaseModel):
    id: int
    sender: str
    subject: str
    snippet: str
    received_at: str
    stage: MailStage
    confidence: int
    reason: str
    state: Literal["changed", "matched", "pending", "ignored", "dismissed", "undone"]
    application_id: int | None = None
    company: str | None = None
    title: str | None = None


class MailView(BaseModel):
    account: MailAccount
    pending: list[MailItem]  # for the person to confirm
    recent: list[MailItem]  # what emails changed or were linked to


class MailClient(BaseModel):
    json_text: str = Field(min_length=2)


class MailConfirm(BaseModel):
    application_id: int
    stage: MailStage


class UsageWindow(BaseModel):
    minutes: int  # 300: 5 hours, 10080: a week
    used_percent: float | None  # None: it has reset since it was read
    resets_at: datetime | None = None


class ProgramUsage(BaseModel):
    id: str  # claude | codex
    installed: bool
    windows: list[UsageWindow]  # the shortest first; empty: not known yet
    read_at: datetime | None = None
    stopped_until: datetime | None = None


class UsageDay(BaseModel):
    day: str
    calls: dict[str, int]  # by program
    tokens: dict[str, int]


class ModelCall(BaseModel):
    id: int
    at: datetime
    stage: str
    provider: str
    model: str | None
    outcome: str  # ok | error | limit
    input_tokens: int | None  # the cached ones included
    output_tokens: int | None
    seconds: float
    error: str


class UsageView(BaseModel):
    """What the model calls used: of the subscriptions, and of the calls a day."""

    programs: list[ProgramUsage]
    calls_today: dict[str, int]  # by stage
    days: list[UsageDay]  # the last 14, today last; empty when there was no call
    recent: list[ModelCall]  # newest first
