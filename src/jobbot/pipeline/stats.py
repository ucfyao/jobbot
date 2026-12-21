"""Stats: the jobs found in a range, followed through every later step.

Three analyses read the same applications:

- the funnel, from found to offer, with why applications stopped at each step;
- a weekly trend of what happened (found, drafted, sent, answered) in each of the last twelve ISO weeks;
- the funnel's counts split by one dimension (source, ATS, score band, master CV, location, work mode,
  search query).

The range picks jobs by the day they were found, so the steps add up. The weekly trend ignores it.
An application counts at a step when it reached that step or any later one, so the steps always nest.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta

from jobbot.domain.models import GhostRisk, Status
from jobbot.pipeline.track import ANSWERED, INTERVIEWED, band

STEPS: list[tuple[str, str]] = [
    ("found", "Found"),
    ("passed", "Passed the gate"),
    ("drafted", "CV drafted"),
    ("approved", "You approved"),
    ("sent", "Sent"),
    ("answered", "Answered"),
    ("interview", "Interview"),
    ("offer", "Offer"),
]
SENT, ANSWERED_STEP, INTERVIEW_STEP = 4, 5, 6
# A status that puts an application at a step (and so at every step before it).
REACHES: list[frozenset[Status]] = [
    frozenset(),
    frozenset({Status.SCORED}),
    frozenset({Status.DRAFTED}),
    frozenset({Status.READY}),
    frozenset({Status.SUBMITTED}),
    frozenset(ANSWERED),
    frozenset(INTERVIEWED),
    frozenset({Status.OFFER}),
]
DIMENSIONS = ("source", "ats", "score", "master", "location", "work_mode", "query")
WEEKS = 12
TOP_REASONS = 3
REASON_CHARS = 60


@dataclass
class Reason:
    text: str
    count: int
    waiting: bool  # still in progress, not lost


@dataclass
class Step:
    key: str
    label: str
    count: int
    reasons: list[Reason] = field(default_factory=list)  # why applications at the step before stopped there


@dataclass
class Week:
    week: str  # the Monday the ISO week starts, YYYY-MM-DD
    found: int = 0
    drafted: int = 0
    sent: int = 0
    answered: int = 0


@dataclass
class Row:
    key: str
    found: int = 0
    passed: int = 0
    sent: int = 0
    answered: int = 0
    interviews: int = 0


@dataclass
class Stats:
    days: int | None
    funnel: list[Step]
    weekly: list[Week]
    by: dict[str, list[Row]]


@dataclass
class _App:
    status: Status
    found_at: datetime
    depth: int  # the index of the furthest step reached
    ghost_risk: str | None
    apply_reason: str
    dims: dict[str, str]
    firsts: dict[Status, datetime]  # when it first reached each status
    sent_at: datetime | None


def _at(text: str) -> datetime:
    value = datetime.fromisoformat(text)
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def _short(reason: str) -> str:
    """The first sentence of an applier's reason, so the same cause groups together."""
    first = reason.strip().split("\n")[0].split(". ")[0].rstrip(".")
    return first if len(first) <= REASON_CHARS else first[: REASON_CHARS - 1].rstrip() + "…"


def _monday(value: datetime) -> date:
    day = value.astimezone(UTC).date()
    return day - timedelta(days=day.weekday())


def _load(conn: sqlite3.Connection) -> list[_App]:
    firsts: dict[int, dict[Status, datetime]] = {}
    for event in conn.execute(
        """SELECT application_id, to_status, MIN(created_at) AS at FROM events
           GROUP BY application_id, to_status"""
    ):
        firsts.setdefault(event["application_id"], {})[Status(event["to_status"])] = _at(event["at"])
    rows = conn.execute(
        """SELECT a.id, a.status, a.submitted_at, j.discovered_at, j.platform, j.ats, j.location, j.work_mode,
                  e.score, e.ghost_risk, e.master,
                  (SELECT s.query FROM job_sources s WHERE s.job_id = j.id AND s.query IS NOT NULL
                   ORDER BY s.rowid LIMIT 1) AS query,
                  (SELECT r.reason FROM apply_runs r WHERE r.application_id = a.id
                   ORDER BY r.id DESC LIMIT 1) AS apply_reason
           FROM applications a JOIN jobs j ON j.id = a.job_id
           LEFT JOIN evaluations e ON e.id = (SELECT MAX(id) FROM evaluations WHERE job_id = j.id)"""
    )
    apps = []
    for row in rows:
        status = Status(row["status"])
        first = firsts.get(row["id"], {})
        reached = {*first, status}
        sent_at = _at(row["submitted_at"]) if row["submitted_at"] else None
        depth = max(i for i, statuses in enumerate(REACHES) if i == 0 or reached & statuses)
        if sent_at is not None:
            depth = max(depth, SENT)
        if status == Status.GATED_OUT and depth <= 1:
            depth = 0  # scored, then gated out by that score
        scored = row["score"] is not None
        apps.append(
            _App(
                status=status,
                found_at=_at(row["discovered_at"]),
                depth=depth,
                ghost_risk=row["ghost_risk"],
                apply_reason=_short(row["apply_reason"] or ""),
                dims={
                    "source": row["platform"],
                    "ats": row["ats"],
                    "score": band(row["score"]),
                    "master": (row["master"] or "(none)") if scored else "(not scored)",
                    "location": (row["location"] or "").split(",")[0].strip() or "(none)",
                    "work_mode": row["work_mode"] or "(unknown)",
                    "query": row["query"] or "(not recorded)",
                },
                firsts=first,
                sent_at=sent_at,
            )
        )
    return apps


def _why(app: _App, step: str) -> tuple[str, bool]:
    """Why an application that reached the step before `step` went no further: (reason, still waiting)."""
    s = app.status
    if s == Status.SKIPPED:
        return "skipped", False
    if step == "passed":
        if s == Status.GATED_OUT:
            return (
                "high ghost risk" if app.ghost_risk == GhostRisk.HIGH else "score below the threshold"
            ), False
        return "not scored yet", True
    if step == "drafted":
        return "waiting to be drafted", True
    if step == "approved":
        return "waiting for your review", True
    if step == "sent":
        if s in (Status.NEEDS_MANUAL, Status.BLOCKED):
            label = "needs you" if s == Status.NEEDS_MANUAL else "blocked"
            return (f"{label}: {app.apply_reason}" if app.apply_reason else label), False
        return "ready, not sent yet", True
    if s == Status.GHOSTED:
        return "ghosted", False
    if s == Status.REJECTED:
        return "rejected", False
    return {"answered": "no answer yet", "interview": "replied, no interview yet"}.get(
        step, "in interviews"
    ), True


def _reasons(stopped: list[_App], step: str) -> list[Reason]:
    counts = Counter(_why(app, step) for app in stopped)
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0][0]))
    reasons = [Reason(text, n, waiting) for (text, waiting), n in ranked[:TOP_REASONS]]
    rest = ranked[TOP_REASONS:]
    if rest:
        reasons.append(Reason("other", sum(n for _, n in rest), all(waiting for (_, waiting), _ in rest)))
    return reasons


def _funnel(apps: list[_App]) -> list[Step]:
    steps = []
    for i, (key, label) in enumerate(STEPS):
        stopped = [app for app in apps if app.depth == i - 1] if i else []
        steps.append(Step(key, label, sum(app.depth >= i for app in apps), _reasons(stopped, key)))
    return steps


def _weekly(apps: list[_App], now: datetime) -> list[Week]:
    last = _monday(now)
    weeks = {
        last - timedelta(weeks=n): Week((last - timedelta(weeks=n)).isoformat())
        for n in range(WEEKS - 1, -1, -1)
    }

    def add(when: datetime | None, name: str) -> None:
        week = weeks.get(_monday(when)) if when else None
        if week is not None:
            setattr(week, name, getattr(week, name) + 1)

    for app in apps:
        add(app.found_at, "found")
        add(app.firsts.get(Status.DRAFTED), "drafted")
        add(app.sent_at, "sent")
        answers = [app.firsts[s] for s in ANSWERED if s in app.firsts]
        add(min(answers) if answers else None, "answered")
    return list(weeks.values())


def _by(apps: list[_App]) -> dict[str, list[Row]]:
    by: dict[str, list[Row]] = {}
    for dim in DIMENSIONS:
        rows: dict[str, Row] = {}
        for app in apps:
            row = rows.setdefault(app.dims[dim], Row(app.dims[dim]))
            row.found += 1
            row.passed += app.depth >= 1
            row.sent += app.depth >= SENT
            row.answered += app.depth >= ANSWERED_STEP
            row.interviews += app.depth >= INTERVIEW_STEP
        by[dim] = sorted(rows.values(), key=lambda row: (-row.found, row.key))
    return by


def stats(conn: sqlite3.Connection, days: int | None = None, now: datetime | None = None) -> Stats:
    """The funnel and breakdown of the jobs found in the last `days` (all when None); the weekly trend."""
    now = now or datetime.now(UTC)
    apps = _load(conn)
    since = now - timedelta(days=days) if days else None
    picked = [app for app in apps if since is None or app.found_at >= since]
    return Stats(days=days, funnel=_funnel(picked), weekly=_weekly(apps, now), by=_by(picked))
