"""approve: move drafted applications that need no second look to ready, without the person.

One passes when its latest score is at least `submit.auto_min_score` and it has no risk flags. The others
stay in review, each with a line saying why. No model is called.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Collection
from dataclasses import dataclass

from jobbot.db import repo
from jobbot.domain.models import Actor, Status
from jobbot.pipeline import progress
from jobbot.settings import SubmitSettings

STAGE = "approve"


@dataclass
class ApproveReport:
    approved: int = 0
    kept: int = 0


def approve(
    conn: sqlite3.Connection, submit: SubmitSettings, *, only: Collection[int] | None = None
) -> ApproveReport:
    report = ApproveReport()
    apps = repo.pending(conn, repo.Stage.APPROVE, None, only=only)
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
        elif score is None or score < submit.auto_min_score:
            why = f"score {'–' if score is None else score}, below {submit.auto_min_score}"
        elif app.risk_flags:
            why = f"{len(app.risk_flags)} to check"
        else:
            repo.transition(conn, app.id, Status.READY, actor=Actor.SYSTEM, note=f"approved at {score}")
            report.approved += 1
            progress.item(STAGE, "ok", f"{score} → ready", application_id=app.id, label=label)
            continue
        report.kept += 1
        progress.item(STAGE, "skip", f"left for you: {why}", application_id=app.id, label=label)
    return report
