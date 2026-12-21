"""LinkedIn Easy Apply, as a jobbot Applier.

Open the job signed in; no Easy Apply button means the job applies on the employer's site, whose link is
read from the page's Apply button and returned for routing. Otherwise walk the modal: upload the
tailored CV, answer unfilled fields (apply/answers.py), press Next/Review, until the send button shows.
Then: in dry-run stop; else hand the filled form to `approve` and send only on True.

A field only the person can answer: in dry-run the form stops there; otherwise `manual` asks the person
to fill it in the open window and continue (up to 3 times), or keep it for later, or skip.
"""

from __future__ import annotations

import asyncio
import contextlib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from jobbot.apply import linkedin_page as lp
from jobbot.apply.answers import Answerer
from jobbot.apply.base import ApplyContext, ApplyOutcome, Approve, Blocked, Filled, OutcomeKind
from jobbot.apply.submit import screenshot, submit_application
from jobbot.domain.models import Ats, BlockReason, Job, Platform

ManualChoice = Literal["continue", "later", "skip"]
Manual = Callable[[str], Awaitable[ManualChoice]]
MAX_STEPS = 12
SUBMIT_SELECTOR = "dialog button[type=submit], div[role=dialog] button[aria-label*=Submit]"


@dataclass
class Given:
    """One answer put in the form, for the answers log."""

    question: str
    answer: str
    source: str


@dataclass
class EasyApplyRun:
    answers: list[Given] = field(default_factory=list)
    external_url: str | None = None


async def external_apply_url(page: Any) -> str | None:
    """The employer's apply page behind LinkedIn's (non-Easy) Apply button: it opens a new tab."""
    button = page.locator("button[aria-label^='Apply to'], a[aria-label^='Apply to']").first
    with contextlib.suppress(Exception):
        if await button.count() == 0:
            return None
        href = await button.get_attribute("href")
        if href and href.startswith("http") and "linkedin.com" not in href:
            return href
        async with page.context.expect_page(timeout=10_000) as opened:
            await button.click()
        tab = await opened.value
        await tab.wait_for_load_state("domcontentloaded")
        url = tab.url
        await tab.close()
        return url
    return None


class EasyApplyApplier:
    name = "easy_apply"

    def __init__(
        self,
        page: Any,
        answerer: Answerer,
        *,
        manual: Manual | None = None,
        shots: Path | None = None,
        pause: float = 1.0,
    ) -> None:
        self.page = page
        self.answerer = answerer
        self.manual = manual
        self.shots = shots
        self.pause = pause  # seconds to wait between steps for the modal to settle
        self.run = EasyApplyRun()

    def can_handle(self, job: Job) -> bool:
        return job.ats == Ats.EASY_APPLY or (job.platform == Platform.LINKEDIN and not job.apply_url)

    async def _sleep(self, factor: float = 1.0) -> None:
        await asyncio.sleep(self.pause * factor)

    async def _shot(self, name: str) -> Path | None:
        return await screenshot(self.page, self.shots / f"{name}.png") if self.shots else None

    async def _blocked(self, reason: BlockReason, detail: str, steps: int = 0) -> ApplyOutcome:
        shot = await self._shot("blocked")
        return ApplyOutcome(
            kind=OutcomeKind.BLOCKED,
            blocked=Blocked(reason=reason, detail=detail, screenshot=shot, steps=steps),
            screenshot=shot,
        )

    async def _fill_step(self, ctx: ApplyContext, step: int) -> tuple[str | None, list[dict]]:
        """Answer every unfilled field of the current step. Returns the first question left for the person."""
        fields = await lp.detect_modal_fields(self.page)
        for item in (f for f in fields if not f.get("filled")):
            label, kind, options = item["label"], item["type"], item.get("options") or []
            answer = await self.answerer.answer(label, kind, options)
            if answer.value is None:
                return label, fields
            if not await lp.fill_field(self.page, item.get("input_id", ""), answer.value, kind):
                return label, fields
            self.run.answers.append(Given(label, answer.value, answer.source))
        return None, fields

    async def apply(self, ctx: ApplyContext, approve: Approve) -> ApplyOutcome:
        page = self.page
        try:
            await page.goto(ctx.job.url, wait_until="domcontentloaded", timeout=30_000)
        except Exception as error:  # playwright raises its own error types
            return ApplyOutcome(kind=OutcomeKind.FAILED, evidence=f"goto failed: {error}")
        await self._sleep(2)
        if not await lp.is_easy_apply_visible(page, timeout=15 if self.pause else 1):
            self.run.external_url = await external_apply_url(page)
            detail = (
                f"external apply: {self.run.external_url}"
                if self.run.external_url
                else "no Easy Apply button"
            )
            return await self._blocked(BlockReason.OTHER, detail)
        if not await lp.click_easy_apply(page):
            return await self._blocked(BlockReason.BROKEN_PAGE, "failed to open Easy Apply modal")

        last_signature, same_step = "", 0
        errors: list[str] = []
        for step in range(1, MAX_STEPS + 1):
            await self._sleep(1.5)
            await lp.scroll_modal_to_bottom(page)
            await lp.upload_resume(page, ctx.cv_path)
            errors = await lp.detect_modal_errors(page)
            tries = 0
            while True:
                left, fields = await self._fill_step(ctx, step)
                if left is None:
                    break
                if ctx.dry_run or self.manual is None:
                    return await self._blocked(
                        BlockReason.MISSING_INFO, f"needs your answer: {left[:80]}", step
                    )
                if tries >= 3:
                    return await self._blocked(
                        BlockReason.MISSING_INFO, f"still unanswered: {left[:80]}", step
                    )
                choice = await self.manual(left)
                if choice == "later":
                    return ApplyOutcome(kind=OutcomeKind.DECLINED, evidence="later, at a field to fill")
                if choice == "skip":
                    return ApplyOutcome(kind=OutcomeKind.SKIPPED, evidence="skipped at a field to fill")
                tries += 1
            signature = "|".join(sorted(f.get("label", "")[:30] for f in fields))
            same_step = same_step + 1 if signature == last_signature else 0
            if same_step >= 3:
                return await self._blocked(
                    BlockReason.STUCK, f"stuck on the same step; errors={errors}", step
                )
            last_signature = signature
            action = await lp.advance_or_stop(page)
            if action.kind == "blocked":
                return await self._blocked(BlockReason.STUCK, f"no way forward: {action.label}", step)
            if action.kind == "no_modal":
                break
            if action.kind == "awaiting_submit":
                return await self._at_send_button(ctx, approve, step)
            await self._sleep(3)
        return await self._blocked(
            BlockReason.STUCK, f"no send button after {MAX_STEPS} steps; errors={errors}"
        )

    async def _at_send_button(self, ctx: ApplyContext, approve: Approve, step: int) -> ApplyOutcome:
        shot = await self._shot("filled")
        filled = Filled(
            submit_selector=SUBMIT_SELECTOR,
            summary=f"{ctx.job.company} — {ctx.job.title} (Easy Apply)",
            fields={given.question: given.answer for given in self.run.answers},
            sources={given.question: given.source for given in self.run.answers},
            screenshot=shot,
            steps=step,
        )
        if ctx.dry_run:
            return ApplyOutcome(kind=OutcomeKind.DRY_RUN, filled=filled, screenshot=shot)
        if not await approve(filled):
            return ApplyOutcome(kind=OutcomeKind.DECLINED, filled=filled, screenshot=shot)
        sent = await submit_application(self.page)
        after = await self._shot("sent")
        kind = OutcomeKind.SUBMITTED if sent else OutcomeKind.UNCONFIRMED
        evidence = "LinkedIn confirmed the application" if sent else "sent, no confirmation seen"
        return ApplyOutcome(kind=kind, filled=filled, evidence=evidence, screenshot=after or shot)
