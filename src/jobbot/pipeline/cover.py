"""Cover: a cover letter for each application that has become ready.

Only ready applications get one: most drafts are never sent, so writing letters at draft time would be
wasted calls. Experience comes from the master CV; the tailored CV only
decides what to emphasise, and tools it added for the job are at most "familiar with". The letter is
normalized to greeting + body + sign-off, checked by the cover letter validator, and printed
to cover.pdf. Validator problems go to the application's risk flags; the letter is kept for review.
"""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Collection
from dataclasses import dataclass, field
from pathlib import Path

from jobbot.db import repo
from jobbot.domain.models import Actor, Job
from jobbot.domain.stages import Stage
from jobbot.facts.profile import Material
from jobbot.facts.validate import sanitize_text, validate_cover_letter
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError, UsageLimitError
from jobbot.llm.quota import QuotaExceeded
from jobbot.llm.usage import calls_for
from jobbot.pipeline import progress
from jobbot.pipeline.draft import NotEditable, PdfRenderer, editable
from jobbot.render.pdf import build_cover_html, render_pdf
from jobbot.settings import DraftSettings

CALL = "write_cover_letters"
UNFINISHED = "cover: has [TODO] placeholders to fill in"
SIGN_OFFS = {"kind regards,", "regards,", "sincerely,", "best regards,"}


@dataclass
class CoverReport:
    written: int = 0
    flagged: int = 0
    errors: list[str] = field(default_factory=list)
    stopped: str = ""


def normalize_cover(cover: str, name: str) -> str:
    """Keep the greeting and body, then the standard sign-off."""
    lines = cover.strip().splitlines()
    greeting = next((i for i, line in enumerate(lines) if line.startswith(("Dear ", "Hi "))), 0)
    body = lines[greeting:]
    signoff = next((i for i, line in enumerate(body) if line.strip().casefold() in SIGN_OFFS), None)
    if signoff is not None:
        body = body[:signoff]
    else:
        while body and any(token in body[-1].casefold() for token in ("@", "github", "linkedin")):
            body.pop()
        if body and body[-1].strip().casefold() == name.casefold():
            body.pop()
            while body and not body[-1].strip():
                body.pop()
            if body and re.fullmatch(r"[^\W\d][^,.!?]{0,30},", body[-1].strip()):  # "Cheers,"
                body.pop()
    return sanitize_text("\n".join(body)) + f"\n\nKind regards,\n{name}"


def learnable_tools(cv_text: str, master: str) -> list[str]:
    """Skills in the tailored CV's TECHNICAL SKILLS that the master never names: added to learn."""
    section = (
        cv_text.split("TECHNICAL SKILLS", 1)[1].split("\nEXPERIENCE", 1)[0]
        if "TECHNICAL SKILLS" in cv_text
        else ""
    )
    found: list[str] = []
    for line in section.splitlines():
        items = line.split(":", 1)[1] if ":" in line else ""
        for item in re.split(r"[,()]", items):
            name = item.strip()
            if name and name.lower() not in master.lower() and name not in found:
                found.append(name)
    return found


def cover_prompt(job: Job, material: Material, cv_text: str, master: str = "") -> tuple[str, str]:
    template = material.cover_template
    block = (
        f"\n=== The candidate's instructions for the letter (follow them EXACTLY) ===\n{template}\n"
        if template
        else ""
    )
    name = material.profile.full_name
    prompt = prompts.load("cover").render(
        template=block,
        company=job.company,
        title=job.title,
        description=job.description[:3500],
        cv=cv_text[:4000],
        master=(master or cv_text)[:6000],
        learnable=", ".join(learnable_tools(cv_text, master)) or "none",
    )
    return prompt, prompts.load("cover_system").render(name=name)


async def edit_cover(
    conn: sqlite3.Connection, app_id: int, text: str, *, render: PdfRenderer | None = None, paper: str = "A4"
) -> None:
    """Save the person's own version of the letter and print it again. No model call: the flags on the
    old text go, and only a [TODO] still in the new one is flagged."""
    app, folder = editable(conn, app_id)
    text = text.strip()
    if not text:
        raise NotEditable("the cover letter is empty")
    if app.cover_path is None:
        raise NotEditable("there is no cover letter yet")
    (folder / "cover.txt").write_text(text, encoding="utf-8")
    pdf = await (render or render_pdf)(build_cover_html(text, paper), folder / "cover.pdf")
    flags = [flag for flag in app.risk_flags if not flag.startswith("cover: ")]
    if "[todo" in text.lower():
        flags.append(UNFINISHED)
    repo.update_application(conn, app_id, cover_path=pdf, risk_flags=flags)
    repo.log_event(conn, app_id, "cover letter edited by you", actor=Actor.HUMAN)


async def cover(
    conn: sqlite3.Connection,
    llm: LLM,
    material: Material,
    cfg: DraftSettings,
    *,
    render: PdfRenderer | None = None,
    limit: int | None = 20,
    only: Collection[int] | None = None,
    paper: str = "A4",
) -> CoverReport:
    to_pdf = render or render_pdf
    report = CoverReport()
    name = material.profile.full_name
    apps = repo.pending(conn, Stage.WRITE_COVER_LETTERS, limit, only=only)
    progress.expect(Stage.WRITE_COVER_LETTERS, len(apps))
    for app in apps:
        job = repo.get_job(conn, app.job_id)
        if job is None or app.cv_path is None:
            continue
        label = progress.job_label(job.company, job.title)
        progress.item(Stage.WRITE_COVER_LETTERS, "busy", "writing", application_id=app.id, label=label)
        cv_text_file = Path(app.cv_path).with_name("cv.txt")
        cv_text = cv_text_file.read_text(encoding="utf-8") if cv_text_file.is_file() else ""
        evaluation = repo.latest_evaluation(conn, job.id)
        master = material.masters.get(
            evaluation.master if evaluation else "", next(iter(material.masters.values()))
        )
        prompt, system = cover_prompt(job, material, cv_text, master)
        try:
            with calls_for(app.id):
                letter = normalize_cover(await llm.complete_text(CALL, prompt, system=system), name)
        except (UsageLimitError, QuotaExceeded) as error:
            report.stopped = str(error)
            break
        except ProviderError as error:
            report.errors.append(f"{job.company} — {job.title}: {error}")
            progress.item(Stage.WRITE_COVER_LETTERS, "error", str(error), application_id=app.id, label=label)
            continue
        folder = Path(app.cv_path).parent
        (folder / "cover.txt").write_text(letter, encoding="utf-8")
        pdf = await to_pdf(build_cover_html(letter, paper), folder / "cover.pdf")
        validation = validate_cover_letter(letter, cfg.validation_mode, master)
        flags = [*app.risk_flags, *(f"cover: {p}" for p in (*validation.errors, *validation.warnings))]
        if "[TODO" in letter:
            flags.append(UNFINISHED)
        repo.update_application(conn, app.id, cover_path=pdf, risk_flags=flags)
        report.written += 1
        report.flagged += len(flags) > len(app.risk_flags)
        added = len(flags) - len(app.risk_flags)
        if added:
            progress.item(
                Stage.WRITE_COVER_LETTERS,
                "warn",
                f"written, {added} to check",
                application_id=app.id,
                label=label,
            )
        else:
            progress.item(Stage.WRITE_COVER_LETTERS, "ok", "written", application_id=app.id, label=label)
    return report
