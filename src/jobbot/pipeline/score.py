"""Score: one model call per job for match score, master CV choice and ghost-job screen.

A job below `gate.match_threshold`, or screened "suspicious" when `gate.drop_high_ghost_risk` is on, is
gated out; the rest move to scored and wait for drafting. Jobs without a description are not picked.
"""

from __future__ import annotations

import logging
import re
import sqlite3
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field

from jobbot.db import repo
from jobbot.domain.models import Actor, Evaluation, GhostRisk, Job, Status
from jobbot.domain.stages import Stage
from jobbot.domain.state import InvalidTransition
from jobbot.facts.profile import Material, candidate_context
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError, UsageLimitError
from jobbot.llm.quota import QuotaExceeded
from jobbot.llm.usage import calls_for
from jobbot.pipeline import progress
from jobbot.settings import GateSettings, SearchQuery

log = logging.getLogger(__name__)

STAGE = Stage.SCORE_JOBS
CALL = "score_jobs"
LEGIT = {"likely-real": GhostRisk.LOW, "caution": GhostRisk.MEDIUM, "suspicious": GhostRisk.HIGH}


@dataclass
class Assessment:
    score: int = 0
    reason: str = ""
    master: str = ""
    legit: str = "caution"
    legit_reason: str = ""


@dataclass
class ScoreReport:
    scored: int = 0
    gated_out: int = 0
    waiting: int = 0  # left for the next run, when the cap or a limit stopped it
    errors: list[str] = field(default_factory=list)
    stopped: str = ""


def parse_score(text: str) -> tuple[int, str]:
    """'<n>|<reason>' with tolerance for missing parts."""
    match = re.search(r"\d{1,3}", text)
    score = max(0, min(100, int(match.group(0)))) if match else 0
    reason = text.split("|", 1)[1].strip() if "|" in text else re.sub(r"^\D*\d{1,3}\D*", "", text).strip()
    return score, reason[:200]


def parse_assessment(reply: str, masters: list[str]) -> Assessment:
    """The MATCH / MASTER / LEGIT lines; an unknown master falls back to the first one."""
    result = Assessment()
    for line in reply.splitlines():
        line = line.strip().lstrip("*#").strip()
        lower = line.lower()
        if lower.startswith("match:"):
            result.score, result.reason = parse_score(line[6:])
        elif lower.startswith("master:"):
            result.master = re.sub(r"[^a-z0-9_.-]", "", line[7:].strip().lower())
        elif lower.startswith("legit:"):
            rest = line[6:].strip()
            result.legit = next((tier for tier in LEGIT if tier in rest.lower()), "caution")
            result.legit_reason = (rest.split("|", 1)[1] if "|" in rest else rest).strip()[:200]
    if result.master not in masters:
        result.master = masters[0]
    return result


def baseline(material: Material, preferred: str) -> str:
    """The master standing for the candidate: the one its search names, else "main" (the first one added),
    else the first by name."""
    masters = material.masters
    return masters.get(preferred) or masters.get("main") or next(iter(masters.values()))


def master_for(
    conn: sqlite3.Connection, job_id: int, queries: Sequence[SearchQuery], masters: Collection[str]
) -> str:
    """The master named by the searches that found this job; "" when none is, or they name different ones."""
    found_by = {(row["query"] or "").strip() for row in repo.job_sources(conn, job_id)}
    named = {q.master for q in queries if q.master in masters and q.keywords.strip() in found_by}
    return named.pop() if len(named) == 1 else ""


def prompt_for(job: Job, material: Material, preferred: str) -> str:
    summaries = "\n\n".join(
        f"### {slug}\n{text[:400] + '...' if len(text) > 400 else text}"
        for slug, text in material.masters.items()
    )
    return prompts.load("score").render(
        name=material.profile.full_name,
        baseline=baseline(material, preferred)[:3000],
        context=candidate_context(material.profile) or "(none given)",
        preferences=material.preferences or "(no preferences file)",
        masters=summaries,
        company=job.company,
        title=job.title,
        location=job.location,
        description=job.description[:3500],
    )


def gated(assessment: Assessment, gate: GateSettings) -> bool:
    if assessment.score < gate.match_threshold:
        return True
    return gate.drop_high_ghost_risk and LEGIT[assessment.legit] == GhostRisk.HIGH


async def score(
    conn: sqlite3.Connection,
    llm: LLM,
    material: Material,
    gate: GateSettings,
    *,
    limit: int | None = None,
    only: Collection[int] | None = None,
    queries: Sequence[SearchQuery] = (),
) -> ScoreReport:
    report = ScoreReport()
    version = prompts.load("score").version
    provider_name = llm.route(CALL)[0].name
    apps = repo.pending(conn, Stage.SCORE_JOBS, limit, only=only)
    progress.expect(STAGE, len(apps))
    for app in apps:
        job = repo.get_job(conn, app.job_id)
        if job is None:
            continue
        label = progress.job_label(job.company, job.title)
        progress.item(STAGE, "busy", "scoring", application_id=app.id, label=label)
        preferred = master_for(conn, job.id, queries, material.masters)
        try:
            with calls_for(app.id):
                reply = await llm.complete_text(CALL, prompt_for(job, material, preferred))
        except (UsageLimitError, QuotaExceeded) as error:
            report.stopped = str(error)
            break
        except ProviderError as error:
            report.errors.append(f"{job.company} — {job.title}: {error}")
            progress.item(STAGE, "error", str(error), application_id=app.id, label=label)
            continue
        assessment = parse_assessment(reply, list(material.masters))
        repo.add_evaluation(
            conn,
            Evaluation(
                job_id=job.id,
                score=assessment.score,
                ghost_risk=LEGIT[assessment.legit],
                reasons=[assessment.reason, f"{assessment.legit}: {assessment.legit_reason}"],
                master=assessment.master,
                provider=provider_name,
                prompt_version=version,
            ),
        )
        try:
            repo.transition(conn, app.id, Status.SCORED, actor=Actor.SYSTEM, note=f"score {assessment.score}")
        except InvalidTransition:  # skipped by the person while it was scored
            progress.item(STAGE, "skip", progress.MOVED_ON, application_id=app.id, label=label)
            continue
        if gated(assessment, gate):
            repo.transition(conn, app.id, Status.GATED_OUT, actor=Actor.SYSTEM, note=assessment.reason)
            report.gated_out += 1
            why = (
                f"score below {gate.match_threshold}"
                if assessment.score < gate.match_threshold
                else "high ghost risk"
            )
            progress.item(
                STAGE, "skip", f"{assessment.score}: gated, {why}", application_id=app.id, label=label
            )
        else:
            report.scored += 1
            progress.item(STAGE, "ok", f"{assessment.score} → draft", application_id=app.id, label=label)
    report.waiting = repo.count_pending(conn, Stage.SCORE_JOBS)
    return report
