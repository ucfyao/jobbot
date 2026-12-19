"""Applications by email: a ready-to-send draft (.eml) with the CV and cover letter attached.

The draft opens in any mail client; the person reads it and sends it. jobbot sends no mail itself.
"""

from __future__ import annotations

from email.message import EmailMessage
from pathlib import Path

from jobbot.apply.base import ApplyContext, ApplyOutcome, Approve, Blocked, OutcomeKind
from jobbot.domain.models import Ats, BlockReason, CandidateProfile, Job


def address(job: Job) -> str | None:
    url = job.apply_url or ""
    if not url.startswith("mailto:"):
        return None
    return url.removeprefix("mailto:").split("?")[0] or None


def build_draft(ctx: ApplyContext, profile: CandidateProfile, cover_text: str) -> EmailMessage:
    message = EmailMessage()
    message["To"] = address(ctx.job) or ""
    message["From"] = profile.personal.email
    message["Subject"] = f"Application: {ctx.job.title} — {profile.personal.full_name}"
    body = (
        cover_text or f"Dear Hiring Manager,\n\nPlease find my CV attached for the {ctx.job.title} role.\n\n"
    )
    if not cover_text:
        body += f"Kind regards,\n{profile.personal.full_name}"
    message.set_content(body)
    for path in (ctx.cv_path, ctx.cover_path):
        if path and Path(path).is_file():
            message.add_attachment(
                Path(path).read_bytes(), maintype="application", subtype="pdf", filename=Path(path).name
            )
    message["X-Unsent"] = "1"  # mail clients open it as a draft
    return message


class EmailApplier:
    name = "email"

    def __init__(self, profile: CandidateProfile) -> None:
        self.profile = profile

    def can_handle(self, job: Job) -> bool:
        return job.ats == Ats.EMAIL or address(job) is not None

    async def apply(self, ctx: ApplyContext, approve: Approve) -> ApplyOutcome:
        cover_file = Path(ctx.cover_path).with_suffix(".txt") if ctx.cover_path else None
        cover_text = cover_file.read_text(encoding="utf-8") if cover_file and cover_file.is_file() else ""
        draft = Path(ctx.cv_path).parent / "application.eml"
        draft.write_bytes(bytes(build_draft(ctx, self.profile, cover_text)))
        detail = f"email draft to {address(ctx.job) or '(no address)'}: {draft}"
        return ApplyOutcome(
            kind=OutcomeKind.BLOCKED,
            blocked=Blocked(reason=BlockReason.MANUAL_ONLY, detail=detail),
            evidence=detail,
        )
