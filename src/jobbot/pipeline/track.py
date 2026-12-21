"""Track: what happens after an application is sent (design §6.8).

A sent application with no answer after `track.follow_up_days` is listed for a follow-up; after
`track.ghost_days` it is marked ghosted. Replies, interviews, rejections and offers are entered by the
person (`jobbot track --replied 12`), as is an application they sent by hand (`--submitted`). Stats
(pipeline/stats.py) read the same events.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field
from datetime import UTC, datetime

from jobbot.db import repo
from jobbot.domain.models import Actor, Status
from jobbot.settings import TrackSettings

ANSWERED = (Status.REPLIED, Status.INTERVIEW, Status.REJECTED, Status.OFFER)
INTERVIEWED = (Status.INTERVIEW, Status.OFFER)
OUTCOMES = {
    "submitted": Status.SUBMITTED,
    "replied": Status.REPLIED,
    "interview": Status.INTERVIEW,
    "rejected": Status.REJECTED,
    "offer": Status.OFFER,
}
BANDS = ((85, "85+"), (75, "75-84"), (60, "60-74"), (0, "<60"))


@dataclass(frozen=True)
class FollowUp:
    application_id: int
    company: str
    title: str
    days: int


@dataclass
class TrackReport:
    follow_ups: list[FollowUp] = field(default_factory=list)
    ghosted: int = 0


def _days(since: datetime, now: datetime) -> int:
    return (now - since).days


def track(conn: sqlite3.Connection, cfg: TrackSettings, now: datetime | None = None) -> TrackReport:
    """Mark long-silent applications ghosted; list the ones due a follow-up."""
    now = now or datetime.now(UTC)
    report = TrackReport()
    for app in repo.list_applications(conn, [Status.SUBMITTED], limit=10_000):
        if app.submitted_at is None:
            continue
        days = _days(app.submitted_at, now)
        if days >= cfg.ghost_days:
            repo.transition(
                conn, app.id, Status.GHOSTED, actor=Actor.SYSTEM, note=f"no answer in {days} days"
            )
            report.ghosted += 1
        elif days >= cfg.follow_up_days and (job := repo.get_job(conn, app.job_id)):
            report.follow_ups.append(FollowUp(app.id, job.company, job.title, days))
    report.follow_ups.sort(key=lambda item: -item.days)
    return report


def record(conn: sqlite3.Connection, app_id: int, outcome: str, note: str = "") -> Status:
    """The person's news about an application: submitted by hand, replied, interview, rejected, offer."""
    target = OUTCOMES[outcome]
    app = repo.get_application(conn, app_id)
    if target == Status.SUBMITTED and app and app.status in (Status.READY, Status.BLOCKED):
        # Sent by hand without a form run: it leaves jobbot's hands first, as the state machine asks.
        repo.transition(conn, app_id, Status.NEEDS_MANUAL, actor=Actor.HUMAN, note="taken over by you")
    repo.transition(conn, app_id, target, actor=Actor.HUMAN, note=note)
    if target != Status.SUBMITTED:
        repo.update_application(conn, app_id, outcome=outcome)
    return target


def band(score: int | None) -> str:
    if score is None:
        return "unscored"
    return next(name for floor, name in BANDS if score >= floor)
