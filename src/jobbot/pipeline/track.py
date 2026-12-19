"""Track: what happens after an application is sent (design §6.8).

A sent application with no answer after `track.follow_up_days` is listed for a follow-up; after
`track.ghost_days` it is marked ghosted. Replies, interviews, rejections and offers are entered by the
person (`jobbot track --replied 12`), as is an application they sent by hand (`--submitted`). Stats read
the events: of the applications sent, how many got any answer and how many an interview, by platform,
ATS and score band.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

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
    repo.transition(conn, app_id, target, actor=Actor.HUMAN, note=note)
    if target != Status.SUBMITTED:
        repo.update_application(conn, app_id, outcome=outcome)
    return target


@dataclass
class Rate:
    sent: int = 0
    answered: int = 0
    interviews: int = 0

    def line(self, name: str) -> str:
        pct = (lambda n: f"{round(100 * n / self.sent)}%") if self.sent else (lambda n: "-")
        return f"{name:<16} sent {self.sent:>4}  answered {self.answered:>3} ({pct(self.answered)})  " + (
            f"interviews {self.interviews:>3} ({pct(self.interviews)})"
        )


@dataclass
class Stats:
    funnel: dict[Status, int]
    total: Rate
    by: dict[str, dict[str, Rate]]


def band(score: int | None) -> str:
    if score is None:
        return "unscored"
    return next(name for floor, name in BANDS if score >= floor)


def stats(conn: sqlite3.Connection, days: int | None = None, now: datetime | None = None) -> Stats:
    """Response rates of the applications sent (in the last `days`, when given)."""
    now = now or datetime.now(UTC)
    since = (now - timedelta(days=days)).isoformat(timespec="seconds") if days else ""
    rows = conn.execute(
        """SELECT a.id, j.platform, j.ats,
                  (SELECT score FROM evaluations e WHERE e.job_id = j.id ORDER BY e.id DESC LIMIT 1) AS score
           FROM applications a JOIN jobs j ON j.id = a.job_id
           WHERE a.submitted_at IS NOT NULL AND a.submitted_at >= ?""",
        (since,),
    ).fetchall()
    reached: dict[int, set[str]] = {}
    for event in conn.execute("SELECT application_id, to_status FROM events"):
        reached.setdefault(event["application_id"], set()).add(event["to_status"])
    total = Rate()
    by: dict[str, dict[str, Rate]] = {"platform": {}, "ats": {}, "score": {}}
    for row in rows:
        seen = reached.get(row["id"], set())
        answered = any(status in seen for status in ANSWERED)
        interviewed = any(status in seen for status in INTERVIEWED)
        keys = {"platform": row["platform"], "ats": row["ats"], "score": band(row["score"])}
        for rate in (total, *(by[dim].setdefault(key, Rate()) for dim, key in keys.items())):
            rate.sent += 1
            rate.answered += answered
            rate.interviews += interviewed
    return Stats(funnel=repo.count_by_status(conn), total=total, by=by)
