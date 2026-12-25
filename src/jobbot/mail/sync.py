"""Gmail sync: find recruiting emails, have the model route each to an application, act on it.

A Gmail search narrows the inbox to likely recruiting mail,
each new email is classified once (stored in mail_messages, so it is never read twice), a sure match
moves its application, and anything less is left for the person to confirm on the dashboard.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel, Field

from jobbot.db import repo
from jobbot.db.connect import now
from jobbot.domain.models import Actor, Status
from jobbot.domain.state import SENT, InvalidTransition
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.quota import QuotaExceeded
from jobbot.mail.gmail import Gmail, Message
from jobbot.settings import MailSettings

Stage = Literal["applied", "replied", "interview", "offer", "rejected", "no_change"]
TARGET: dict[str, Status] = {
    "applied": Status.SUBMITTED,
    "replied": Status.REPLIED,
    "interview": Status.INTERVIEW,
    "offer": Status.OFFER,
    "rejected": Status.REJECTED,
}
# Applications an email can be about: sent, or that may have been sent by hand.
OPEN = (
    Status.READY,
    Status.SUBMITTED,
    Status.REPLIED,
    Status.INTERVIEW,
    Status.GHOSTED,
)
BODY_LIMIT = 6000

# The Gmail query, with the ATS and job sites common in Australia.
SUBJECT_TERMS = [
    "application", "thank you for applying", "thanks for applying", "application received",
    "application submitted", "your application", "interview", "assessment", "coding challenge",
    "take-home", "availability", "offer", "offer letter", "referral", "recruiter", "hiring team",
    "regret to inform", "not moving forward", "not selected", "application unsuccessful",
    "moving forward with other candidates", "unable to proceed", "position has been filled",
    "hiring freeze", "position on hold", "withdrawn", "invitation", "updated invitation", "reschedule",
    "rescheduled", "next steps", "phone screen", "screening call", "let's chat", "quick chat",
]  # fmt: skip
FROM_TERMS = [
    "careers@", "jobs@", "recruiting@", "talent@", "no-reply@greenhouse.io",
    "no-reply@us.greenhouse-mail.io", "no-reply@ashbyhq.com", "@smartrecruiters.com", "@workablemail.com",
    "@hire.lever.co", "@myworkday.com", "@workdaymail.com", "@greenhouse.io", "@ashbyhq.com",
    "@calendly.com", "@savvycal.com", "calendar-notification@google.com", "@pageuppeople.com",
    "@jobadder.com", "@livehire.com", "@successfactors.com", "@icims.com", "jobs-noreply@linkedin.com",
    "@seek.com.au", "@indeed.com",
]  # fmt: skip
FULL_TEXT_TERMS = [
    "thank you for applying", "thanks for applying", "book a time", "book the best time",
    "schedule a call", "microsoft teams meeting", "calendly.com", "savvycal.com",
]  # fmt: skip
EXCLUDE_SUBJECT_TERMS = [
    "newsletter", "webinar", "course", "discount", "event invitation", "job alert",
    "jobs you may be interested in", "matched new opportunities", "recommended jobs",
]  # fmt: skip


def query(days: int) -> str:
    def quoted(term: str) -> str:
        return '"' + term.replace('"', '\\"') + '"'

    subject = " OR ".join(f"subject:{quoted(t)}" for t in SUBJECT_TERMS)
    sender = " OR ".join(f"from:{quoted(t)}" for t in FROM_TERMS)
    text = " OR ".join(quoted(t) for t in FULL_TEXT_TERMS)
    exclude = " ".join(f"-subject:{quoted(t)}" for t in EXCLUDE_SUBJECT_TERMS)
    return f"newer_than:{days}d (({subject}) OR ({sender}) OR ({text})) {exclude}"


class Route(BaseModel):
    relevant: bool
    match: int | None = None
    stage: Stage = "no_change"
    confidence: int = Field(default=0, ge=0, le=100)
    reason: str = ""


@dataclass
class MailReport:
    read: int = 0
    changed: list[str] = field(default_factory=list)  # "Company: rejected"
    pending: int = 0
    stopped: str = ""  # the daily cap or the subscription limit cut it short
    errors: list[str] = field(default_factory=list)


def _open_applications(conn: sqlite3.Connection) -> list[tuple[int, str, str]]:
    rows = conn.execute(
        f"""SELECT a.id, j.company, j.title FROM applications a JOIN jobs j ON j.id = a.job_id
            WHERE a.status IN ({",".join("?" * len(OPEN))}) ORDER BY a.updated_at DESC LIMIT 200""",
        [s.value for s in OPEN],
    ).fetchall()
    return [(r["id"], r["company"], r["title"]) for r in rows]


def _email_text(message: Message) -> str:
    return (
        f"From: {message.sender}\nSubject: {message.subject}\nDate: {message.received_at}\n\n"
        f"{message.body[:BODY_LIMIT]}"
    )


def _store(
    conn: sqlite3.Connection, message: Message, route: Route | None, app_id: int | None, state: str
) -> int:
    cursor = conn.execute(
        """INSERT INTO mail_messages (gmail_id, thread_id, sender, subject, snippet, received_at, relevant,
               stage, confidence, reason, application_id, state, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            message.id, message.thread_id, message.sender, message.subject, message.snippet,
            message.received_at, int(bool(route and route.relevant)), route.stage if route else "no_change",
            route.confidence if route else 0, route.reason if route else "", app_id, state, now(),
        ),
    )  # fmt: skip
    return int(cursor.lastrowid or 0)


def apply_route(conn: sqlite3.Connection, mail_id: int, app_id: int, stage: str, *, actor: Actor) -> str:
    """Move the application as the email says and link the event; returns the mail's new state."""
    target = TARGET.get(stage)
    app = repo.get_application(conn, app_id)
    if target is None or app is None:
        return "matched"
    subject = conn.execute("SELECT subject, sender FROM mail_messages WHERE id = ?", (mail_id,)).fetchone()
    note = f"email from {subject['sender']}: {subject['subject']}"[:300]
    # Already there, or a receipt for one that has gone further: it only confirms that it was sent.
    if app.status == target or (target == Status.SUBMITTED and app.status in SENT):
        repo.confirm_sent(conn, app_id, f"confirmed by {note}"[:300], actor=actor)
        conn.execute(
            "UPDATE mail_messages SET application_id = ?, state = 'matched' WHERE id = ?", (app_id, mail_id)
        )
        return "matched"
    repo.transition(conn, app_id, target, actor=actor, note=note)
    event_id = conn.execute(
        "SELECT id FROM events WHERE application_id = ? ORDER BY id DESC LIMIT 1", (app_id,)
    ).fetchone()["id"]
    conn.execute(
        """UPDATE mail_messages SET application_id = ?, stage = ?, event_id = ?, state = 'changed'
           WHERE id = ?""",
        (app_id, stage, event_id, mail_id),
    )
    return "changed"


async def sync(conn: sqlite3.Connection, gmail: Gmail, llm: LLM, cfg: MailSettings) -> MailReport:
    report = MailReport()
    ids = await gmail.search(query(cfg.search_days), cfg.max_messages)
    known = {row[0] for row in conn.execute("SELECT gmail_id FROM mail_messages")}
    new = [i for i in reversed(ids) if i not in known]  # oldest first, so a later email wins
    applications = _open_applications(conn)
    listing = "\n".join(f"{n}. {company}: {title}" for n, (_, company, title) in enumerate(applications, 1))
    template = prompts.load("mail")
    for gmail_id in new:
        try:
            message = await gmail.message(gmail_id)
        except Exception as error:  # one unreadable email must not stop the rest
            report.errors.append(f"email {gmail_id}: {error}")
            continue
        report.read += 1
        prompt = template.render(applications=listing or "(none)", email=_email_text(message))
        try:
            route = await llm.complete("read_replies", prompt, Route, use_cache=False)
        except QuotaExceeded as error:
            report.stopped = str(error)
            break
        app_id = None
        if route.match and 1 <= route.match <= len(applications):
            app_id = applications[route.match - 1][0]
        if not route.relevant:
            _store(conn, message, route, None, "ignored")
            continue
        sure = app_id is not None and route.confidence >= cfg.auto_confidence and route.stage in TARGET
        mail_id = _store(conn, message, route, app_id, "pending")
        if sure and app_id is not None:
            try:
                if apply_route(conn, mail_id, app_id, route.stage, actor=Actor.SYSTEM) == "changed":
                    company = next(c for i, c, _ in applications if i == app_id)
                    report.changed.append(f"{company}: {route.stage}")
                continue
            except InvalidTransition:
                pass  # e.g. an interview email for an application already rejected: the person decides
            conn.execute("UPDATE mail_messages SET state = 'pending' WHERE id = ?", (mail_id,))
        if route.stage == "no_change" and app_id is not None:
            conn.execute("UPDATE mail_messages SET state = 'matched' WHERE id = ?", (mail_id,))
            continue
        report.pending += 1
    return report
