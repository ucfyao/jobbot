"""Draft: a CV tailored to each scored job.

The base is the master CV scoring chose. Each attempt is a fresh call; the problems of earlier attempts
are added to the prompt. The model returns JSON, the code assembles the text (the header from the
profile), the validator checks it, then a second call (the judge) looks for fabrication. The last
attempt is kept even when it did not pass, with its problems in `risk_flags`, for review. Skills the
master does not name (asked for with `add_skills`) and the judge's notes go to `risk_flags` too. With
`skip_review`, a CV just written that needs no second look is approved at once; the ones that already
waited, or that the person took back, stay theirs to decide.
"""

from __future__ import annotations

import json
import logging
import re
import sqlite3
from collections.abc import Awaitable, Callable, Collection
from dataclasses import dataclass, field
from pathlib import Path

from jobbot.db import repo
from jobbot.domain.models import Actor, Application, Job, Status
from jobbot.domain.stages import Stage
from jobbot.domain.state import EDITABLE, FILLING, REDRAFTABLE, InvalidTransition
from jobbot.facts.profile import Material
from jobbot.facts.resume import TailoredResume, assemble_resume_text
from jobbot.facts.validate import BANNED_WORDS, validate_resume
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError, UsageLimitError
from jobbot.llm.quota import QuotaExceeded
from jobbot.llm.usage import calls_for
from jobbot.pipeline import progress
from jobbot.pipeline.approve import approve_one, second_look
from jobbot.render.pdf import build_resume_html, parse_resume, render_pdf
from jobbot.settings import DraftSettings, SubmitSettings

log = logging.getLogger(__name__)

CALL = "tailor_cvs"
CHECK_CALL = "check_cvs"

PdfRenderer = Callable[[str, Path], Awaitable[Path]]

EDITED = "edited by you: the checks above ran on the CV before your edit"


class NotEditable(ValueError):
    """The CV cannot be changed or redrafted now, and why."""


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
    """The judge's issues, one per note: it often answers with a list, after a lead-in line ending in ":"
    that is not a note itself."""
    notes = [re.sub(r"^(?:[-*\u2022]|\d+[.)])\s+", "", line.strip()) for line in issues.splitlines()]
    return [note for note in notes if note and not note.endswith(":")]


@dataclass
class DraftReport:
    drafted: int = 0
    flagged: int = 0
    approved: int = 0  # of them, without the person (`skip_review`)
    errors: list[str] = field(default_factory=list)
    stopped: str = ""


# What the prompts say about skills the master does not name, by `draft.add_skills`.
STRETCH = {
    True: "You MAY add tools the job asks for that the candidate could pick up quickly given this stack "
    "(Kubernetes if Docker, Terraform if AWS, Redis if PostgreSQL), so the CV hits the job's keywords. Put "
    "them in SKILLS only; never claim past work with them. No languages or frameworks from an unrelated "
    "domain.",
    False: "Add NO other skill, however close it is or however much the job asks for it. The same skill in "
    "the job's wording is fine.",
}
JUDGE_SKILLS = {
    True: "- Adding a closely related tool, or any LEARNABLE skill given their existing stack, is a MINOR "
    "STRETCH, not fabrication.",
    False: "- Adding a skill the original does not name is NOT a minor stretch: FAIL it, however close or "
    "learnable it is. The same skill in other words is fine.",
}


def tailor_prompt(avoid: list[str], *, add_skills: bool = False) -> str:
    notes = "\n## AVOID THESE ISSUES (from previous attempt):\n" + "\n".join(f"- {n}" for n in avoid[-5:])
    return prompts.load("tailor").render(
        banned=", ".join(BANNED_WORDS), avoid=notes if avoid else "", stretch=STRETCH[add_skills]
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


async def judge(
    llm: LLM, material: Material, original: str, tailored: str, title: str, *, add_skills: bool = False
) -> Judgement:
    me = material.profile
    contact = [
        me.full_name,
        me.location,
        me.email,
        me.phone_display,
        me.linkedin_url,
        me.github_url,
        me.website_url,
    ]
    prompt = prompts.load("judge").render(
        header=" | ".join(part for part in contact if part),
        title=title,
        original=original,
        tailored=tailored,
        skills=JUDGE_SKILLS[add_skills],
    )
    return parse_judgement(await llm.complete_text(CHECK_CALL, prompt))


async def tailor_resume(
    llm: LLM, material: Material, master: str, job: Job, cfg: DraftSettings, requests: str = ""
) -> Tailored:
    """Tailor `master` to `job`. `requests` is what the person asked of this version, if anything."""
    resume = material.masters[master]
    standing = (
        "\nTHE CANDIDATE'S INSTRUCTIONS FOR EVERY CV (follow them within the rules above):\n"
        f"{material.cv_template}\n"
        if material.cv_template
        else ""
    )
    asked = (
        f"\nTHE CANDIDATE ASKS THIS OF THIS VERSION (follow it within the rules above):\n{requests.strip()}\n"
        if requests.strip()
        else ""
    )
    user = prompts.load("tailor_input").render(resume=resume, requests=standing + asked, **job_text(job))
    avoid: list[str] = []
    result = Tailored(text="", status="exhausted_retries", attempts=0)
    for attempt in range(cfg.max_retries + 1):
        result.attempts = attempt + 1
        try:
            data = await llm.complete(
                CALL, user, TailoredResume, system=tailor_prompt(avoid, add_skills=cfg.add_skills)
            )
        except ProviderError as error:
            if isinstance(error, UsageLimitError):
                raise
            avoid.append("Output was not valid JSON. Return ONLY the JSON object, nothing else.")
            result.errors = [f"invalid output: {error}"]
            continue
        validation = validate_resume(data, cfg.validation_mode, resume)
        result.text = assemble_resume_text(data, material.profile, job.title)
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
        verdict = await judge(llm, material, resume, result.text, job.title, add_skills=cfg.add_skills)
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
    limit: int | None = 15,
    only: Collection[int] | None = None,
    paper: str = "A4",
    submit: SubmitSettings | None = None,
) -> DraftReport:
    """Tailor a CV for each scored job, write cv.txt / cv.pdf / tailor.json under output/<job id>/,
    and move the application to drafted. `submit` holds the score `cfg.skip_review` approves from."""
    to_pdf = render or render_pdf
    report = DraftReport()
    apps = repo.pending(conn, Stage.TAILOR_CVS, limit, only=only)
    progress.expect(Stage.TAILOR_CVS, len(apps))
    for app in apps:
        job = repo.get_job(conn, app.job_id)
        evaluation = repo.latest_evaluation(conn, app.job_id)
        if job is None:
            continue
        master = (
            evaluation.master
            if evaluation and evaluation.master in material.masters
            else next(iter(material.masters))
        )
        label = progress.job_label(job.company, job.title)
        progress.item(
            Stage.TAILOR_CVS, "busy", f"tailoring from {master}", application_id=app.id, label=label
        )
        try:
            with calls_for(app.id):
                tailored = await tailor_resume(llm, material, master, job, cfg)
        except (UsageLimitError, QuotaExceeded) as error:
            report.stopped = str(error)
            break
        except ProviderError as error:
            report.errors.append(f"{job.company} — {job.title}: {error}")
            progress.item(Stage.TAILOR_CVS, "error", str(error), application_id=app.id, label=label)
            continue
        if not tailored.text:
            why = f"no usable CV after {tailored.attempts} attempts"
            report.errors.append(f"{job.company} — {job.title}: {why}")
            progress.item(Stage.TAILOR_CVS, "error", why, application_id=app.id, label=label)
            continue
        await _save(conn, app.id, output / str(job.id), master, tailored, to_pdf, paper)
        try:
            note = f"{master}: {tailored.status}"
            repo.transition(conn, app.id, Status.DRAFTED, actor=Actor.SYSTEM, note=note)
        except InvalidTransition:  # skipped by the person while the CV was written
            progress.item(Stage.TAILOR_CVS, "skip", progress.MOVED_ON, application_id=app.id, label=label)
            continue
        report.drafted += 1
        report.flagged += bool(tailored.risk_flags)
        flags = len(tailored.risk_flags)
        if flags:
            progress.item(
                Stage.TAILOR_CVS, "warn", f"{master}: {flags} to check", application_id=app.id, label=label
            )
        else:
            progress.item(
                Stage.TAILOR_CVS, "ok", f"{master}: {tailored.status}", application_id=app.id, label=label
            )
        if cfg.skip_review and submit is not None:
            score = evaluation.score if evaluation else None
            if second_look(score, tailored.risk_flags, submit.auto_min_score) is None and approve_one(
                conn, app.id, score
            ):
                report.approved += 1
                progress.item(
                    Stage.TAILOR_CVS, "info", "approved without you", application_id=app.id, label=label
                )
    return report


async def _save(
    conn: sqlite3.Connection,
    app_id: int,
    folder: Path,
    master: str,
    tailored: Tailored,
    to_pdf: PdfRenderer,
    paper: str = "A4",
) -> None:
    """Write cv.txt, tailor.json and cv.pdf, and put the CV and its flags on the application."""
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
    cv_pdf = await to_pdf(build_resume_html(parse_resume(tailored.text), paper), folder / "cv.pdf")
    repo.update_application(conn, app_id, cv_path=cv_pdf, risk_flags=tailored.risk_flags)


def editable(conn: sqlite3.Connection, app_id: int, *, redraft: bool = False) -> tuple[Application, Path]:
    """The application and its CV folder, if its CV may be edited (or redrafted) now."""
    app = repo.get_application(conn, app_id)
    if app is None:
        raise KeyError(app_id)
    if app.status not in (REDRAFTABLE if redraft else EDITABLE):
        raise NotEditable(
            f"the CV of a {app.status} application cannot be {'redrafted' if redraft else 'changed'}"
        )
    if app.cv_path is None:
        raise NotEditable("there is no CV yet")
    if repo.filling(app.filling_since, repo.at_work(conn)):  # what it sends must not change under it
        raise NotEditable(FILLING)
    return app, Path(app.cv_path).parent


async def edit_cv(
    conn: sqlite3.Connection, app_id: int, text: str, *, render: PdfRenderer | None = None, paper: str = "A4"
) -> None:
    """Save the person's own version of the CV text and print it again. No model call: the checks are not
    run again, so a CV that had flags says it was edited after them."""
    app, folder = editable(conn, app_id)
    text = text.strip()
    if not text:
        raise NotEditable("the CV is empty")
    (folder / "cv.txt").write_text(text, encoding="utf-8")
    cv_pdf = await (render or render_pdf)(build_resume_html(parse_resume(text), paper), folder / "cv.pdf")
    flags = app.risk_flags
    if flags and EDITED not in flags:
        flags = [*flags, EDITED]
    repo.update_application(conn, app_id, cv_path=cv_pdf, risk_flags=flags)
    repo.log_event(conn, app_id, "CV edited by you", actor=Actor.HUMAN)


def last_master(folder: Path) -> str | None:
    try:
        return json.loads((folder / "tailor.json").read_text(encoding="utf-8")).get("master")
    except (OSError, ValueError):
        return None


async def redraft(
    conn: sqlite3.Connection,
    llm: LLM,
    material: Material,
    cfg: DraftSettings,
    output: Path,
    app_id: int,
    master: str | None,
    requests: str,
    *,
    render: PdfRenderer | None = None,
    paper: str = "A4",
) -> Tailored:
    """Tailor the CV again, from `master` (default: the one it came from) and with the person's requests.

    It keeps its status and loses its cover letter, which was written for the old CV. Model errors are
    raised for the caller to report."""
    app, folder = editable(conn, app_id, redraft=True)
    master = master or last_master(folder) or next(iter(material.masters))
    if master not in material.masters:
        raise NotEditable(f"no master CV called {master!r}")
    job = repo.get_job(conn, app.job_id)
    assert job is not None
    with calls_for(app_id):
        tailored = await tailor_resume(llm, material, master, job, cfg, requests)
    if not tailored.text:
        raise NotEditable(f"no usable CV after {tailored.attempts} attempts: {'; '.join(tailored.errors)}")
    await _save(conn, app_id, folder, master, tailored, render or render_pdf, paper)
    note = f"redrafted from {master}: {tailored.status}" + (
        f"; asked: {requests.strip()}" if requests.strip() else ""
    )
    # Making the CV again is work on the material, not a decision: the status stays. The letter was
    # written for the old CV, so it goes, and the next step is to write it again.
    repo.update_application(conn, app_id, cover_path=None)
    repo.log_event(conn, app_id, note, actor=Actor.HUMAN)
    return tailored
