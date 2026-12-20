"""Draft: a CV tailored to each scored job.

The base is the master CV scoring chose. Each attempt is a fresh call; the problems of earlier attempts
are added to the prompt. The model returns JSON, the code assembles the text (the header from the
profile), the validator checks it, then a second call (the judge) looks for fabrication. The last
attempt is kept even when it did not pass, with its problems in `risk_flags`, for review. Skills added
for the job (learnable stretches the prompt allows) and the judge's notes go to `risk_flags` too.
"""

from __future__ import annotations

import json
import logging
import re
import sqlite3
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path

from jobbot.db import repo
from jobbot.domain.models import Actor, Job, Status
from jobbot.facts.profile import Material
from jobbot.facts.resume import TailoredResume, assemble_resume_text
from jobbot.facts.validate import BANNED_WORDS, validate_resume
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError, UsageLimitError
from jobbot.llm.quota import QuotaExceeded
from jobbot.render.pdf import build_resume_html, parse_resume, render_pdf
from jobbot.settings import DraftSettings

log = logging.getLogger(__name__)

STAGE = "draft"
JUDGE_STAGE = "judge"

PdfRenderer = Callable[[str, Path], Awaitable[Path]]


@dataclass
class Judgement:
    passed: bool
    issues: str


@dataclass
class Tailored:
    text: str
    status: str  # approved | approved_with_judge_warning | failed_validation | exhausted_retries
    attempts: int
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    judge: str = ""

    @property
    def risk_flags(self) -> list[str]:
        flags = [*self.errors, *self.warnings]
        # The judge's notes show even when it passed the CV: the stretches it allowed are for you to check.
        if self.judge.strip().rstrip(".").lower() not in ("", "none"):
            flags += [f"judge: {note}" for note in judge_notes(self.judge)]
        return flags


def judge_notes(issues: str) -> list[str]:
    """The judge's issues, one per note: it often answers with a list."""
    notes = [re.sub(r"^(?:[-*\u2022]|\d+[.)])\s+", "", line.strip()) for line in issues.splitlines()]
    return [note for note in notes if note]


@dataclass
class DraftReport:
    drafted: int = 0
    flagged: int = 0
    errors: list[str] = field(default_factory=list)
    stopped: str = ""


def _skills(material: Material) -> str:
    boundary = material.profile.skills_boundary
    return "\n".join(
        f"{cat.replace('_', ' ').title()}: {', '.join(items)}" for cat, items in boundary.items() if items
    )


def tailor_prompt(material: Material, avoid: list[str]) -> str:
    facts = material.profile.resume_facts
    notes = "\n## AVOID THESE ISSUES (from previous attempt):\n" + "\n".join(f"- {n}" for n in avoid[-5:])
    return prompts.load("tailor").render(
        skills=_skills(material) or "(as in the resume)",
        banned=", ".join(BANNED_WORDS),
        metrics=", ".join(facts.real_metrics) or "N/A",
        companies=", ".join(facts.preserved_companies) or "N/A",
        projects=", ".join(facts.preserved_projects) or "N/A",
        school=facts.preserved_school or "N/A",
        education_level=material.profile.education_level,
        avoid=notes if avoid else "",
    )


def job_text(job: Job) -> dict[str, str]:
    return {
        "title": job.title,
        "company": job.company or "the company",
        "location": job.location or "N/A",
        "description": job.description[:6000],
    }


def parse_judgement(reply: str) -> Judgement:
    """PASS only when the reply says 'VERDICT: PASS'; the issues follow 'ISSUES:'."""
    upper = reply.upper()
    issues = "none"
    if "ISSUES:" in upper:
        issues = reply[upper.index("ISSUES:") + 7 :].strip()
    return Judgement(passed=bool(re.search(r"VERDICT:\s*PASS", upper)), issues=issues)


async def judge(llm: LLM, material: Material, original: str, tailored: str, title: str) -> Judgement:
    facts = material.profile.resume_facts
    skills = ", ".join(s for items in material.profile.skills_boundary.values() for s in items)
    me = material.profile.personal
    contact = [me.full_name, me.location, me.email, me.phone, me.linkedin_url, me.github_url, me.website_url]
    prompt = prompts.load("judge").render(
        header=" | ".join(part for part in contact if part),
        skills=skills or "N/A",
        metrics=", ".join(facts.real_metrics) or "N/A",
        title=title,
        original=original,
        tailored=tailored,
    )
    return parse_judgement(await llm.complete_text(JUDGE_STAGE, prompt))


async def tailor_resume(llm: LLM, material: Material, master: str, job: Job, cfg: DraftSettings) -> Tailored:
    resume = material.masters[master]
    user = prompts.load("tailor_input").render(resume=resume, **job_text(job))
    avoid: list[str] = []
    result = Tailored(text="", status="exhausted_retries", attempts=0)
    for attempt in range(cfg.max_retries + 1):
        result.attempts = attempt + 1
        try:
            data = await llm.complete(STAGE, user, TailoredResume, system=tailor_prompt(material, avoid))
        except ProviderError as error:
            if isinstance(error, UsageLimitError):
                raise
            avoid.append("Output was not valid JSON. Return ONLY the JSON object, nothing else.")
            result.errors = [f"invalid output: {error}"]
            continue
        validation = validate_resume(data, material.profile, cfg.validation_mode, resume)
        result.text = assemble_resume_text(data, material.profile)
        result.warnings, result.errors = validation.warnings, validation.errors
        if not validation.passed:
            avoid.extend(validation.errors)
            if attempt < cfg.max_retries:
                continue
            result.status = "failed_validation"
            return result
        if cfg.validation_mode == "lenient":
            result.status = "approved"
            return result
        verdict = await judge(llm, material, resume, result.text, job.title)
        result.judge = verdict.issues
        if verdict.passed:
            result.status = "approved"
            return result
        avoid.append(f"Judge rejected: {verdict.issues}")
        if attempt < cfg.max_retries:
            continue
        result.status = "approved_with_judge_warning"
        return result
    return result


async def draft(
    conn: sqlite3.Connection,
    llm: LLM,
    material: Material,
    cfg: DraftSettings,
    output: Path,
    *,
    render: PdfRenderer | None = None,
    limit: int = 15,
) -> DraftReport:
    """Tailor a CV for each scored job, write cv.txt / cv.pdf / tailor.json under output/<job id>/,
    and move the application to drafted."""
    to_pdf = render or render_pdf
    report = DraftReport()
    for app in repo.pending(conn, repo.Stage.DRAFT, limit):
        job = repo.get_job(conn, app.job_id)
        evaluation = repo.latest_evaluation(conn, app.job_id)
        if job is None:
            continue
        master = (
            evaluation.master
            if evaluation and evaluation.master in material.masters
            else next(iter(material.masters))
        )
        try:
            tailored = await tailor_resume(llm, material, master, job, cfg)
        except (UsageLimitError, QuotaExceeded) as error:
            report.stopped = str(error)
            break
        except ProviderError as error:
            report.errors.append(f"{job.company} — {job.title}: {error}")
            continue
        if not tailored.text:
            report.errors.append(
                f"{job.company} — {job.title}: no usable CV after {tailored.attempts} attempts"
            )
            continue
        folder = output / str(job.id)
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "cv.txt").write_text(tailored.text, encoding="utf-8")
        report_data = {
            "master": master,
            "status": tailored.status,
            "attempts": tailored.attempts,
            "errors": tailored.errors,
            "warnings": tailored.warnings,
            "judge": tailored.judge,
        }
        (folder / "tailor.json").write_text(json.dumps(report_data, indent=2), encoding="utf-8")
        cv_pdf = await to_pdf(build_resume_html(parse_resume(tailored.text)), folder / "cv.pdf")
        repo.update_application(conn, app.id, cv_path=cv_pdf, risk_flags=tailored.risk_flags)
        repo.transition(conn, app.id, Status.DRAFTED, actor=Actor.SYSTEM, note=f"{master}: {tailored.status}")
        report.drafted += 1
        report.flagged += bool(tailored.risk_flags)
    return report
