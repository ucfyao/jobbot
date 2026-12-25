"""approve: move drafted applications that need no second look to ready, without the person.

One passes when its score is at least `submit.auto_min_score` and it has no risk flags. With
`draft.skip_review` the draft stage asks this of each CV it has just written (pipeline/draft.py). The stage
here, run only by name, asks it of every CV in review; the ones it leaves get a line saying why. No model is
called.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Collection, Sequence
from dataclasses import dataclass

from jobbot.db import repo
from jobbot.domain.models import Actor, Status
from jobbot.domain.stages import Stage
from jobbot.domain.state import InvalidTransition
from jobbot.pipeline import progress
from jobbot.settings import SubmitSettings

STAGE = Stage.APPROVE_CVS


@dataclass
class ApproveReport:
    approved: int = 0
    kept: int = 0


def second_look(score: int | None, risk_flags: Sequence[str], min_score: int) -> str | None:
    """Why the person should see this CV first; None when it needs no second look."""
    if score is None or score < min_score:
        return f"score {'–' if score is None else score}, below {min_score}"
    return f"{len(risk_flags)} to check" if risk_flags else None


def approve_one(conn: sqlite3.Connection, app_id: int, score: int | None) -> bool:
    """Approve it for the person; False when they moved it on meanwhile."""
    try:
        repo.transition(conn, app_id, Status.READY, actor=Actor.SYSTEM, note=f"approved at {score}")
    except InvalidTransition:
        return False
    return True


def approve(
    conn: sqlite3.Connection, submit: SubmitSettings, *, only: Collection[int] | None = None
) -> ApproveReport:
    report = ApproveReport()
    apps = repo.pending(conn, Stage.APPROVE_CVS, None, only=only)
    progress.expect(STAGE, len(apps))
    for app in apps:
        job = repo.get_job(conn, app.job_id)
        if job is None:
            continue
        label = progress.job_label(job.company, job.title)
        evaluation = repo.latest_evaluation(conn, app.job_id)
        score = evaluation.score if evaluation else None
        if app.cv_path is None:
            why = "it has no CV"
        else:
            why = second_look(score, app.risk_flags, submit.auto_min_score)
        if why is None:
            if not approve_one(conn, app.id, score):
                progress.item(STAGE, "skip", progress.MOVED_ON, application_id=app.id, label=label)
                continue
            report.approved += 1
            progress.item(STAGE, "ok", f"{score} → ready", application_id=app.id, label=label)
            continue
        report.kept += 1
        progress.item(STAGE, "skip", f"left for you: {why}", application_id=app.id, label=label)
    return report
