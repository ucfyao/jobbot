"""Easy Apply in a real (headless) browser against saved fixtures and a full three-step flow page."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from playwright.async_api import async_playwright

from jobbot.apply import linkedin_page as lp
from jobbot.apply.answers import AnswerBook, Answerer, AnswerRule
from jobbot.apply.base import ApplyContext, Filled, OutcomeKind
from jobbot.apply.easy_apply import EasyApplyApplier, external_apply_url
from jobbot.apply.submit import submit_application
from jobbot.domain.models import Application, Ats, BlockReason, CandidateProfile, Job, Platform, Status

pytestmark = [
    pytest.mark.browser,
    pytest.mark.usefixtures("quick_waits"),
    pytest.mark.asyncio(loop_scope="module"),
]
FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "easy_apply"
NOW = datetime(2026, 12, 19, tzinfo=UTC)
PROFILE = CandidateProfile.model_validate(
    {
        "personal": {
            "first_name": "Alex",
            "last_name": "Example",
            "phone_country_code": "+61",
            "phone": "400 111 222",
            "location": "Sydney, NSW",
        },
        "work_authorization": {"status": "permanent resident", "sponsorship_needed": "no"},
    }
)
GENDER = """<label for="gender">Gender</label>
<select id="gender"><option>Select an option</option><option>Female</option><option>Male</option></select>"""


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def browser() -> AsyncIterator[Any]:
    async with async_playwright() as playwright:
        launched = await playwright.chromium.launch()
        yield launched
        await launched.close()


@pytest_asyncio.fixture(loop_scope="module")
async def page(browser: Any) -> AsyncIterator[Any]:
    context = await browser.new_context()  # one browser for the file, a fresh context per test
    yield await context.new_page()
    await context.close()


class FakeLLM:
    def __init__(self) -> None:
        self.prompts: list[str] = []

    async def complete_text(
        self, stage: str, prompt: str, *, system: str = "", use_cache: bool = True
    ) -> str:
        self.prompts.append(prompt)
        return "Your payments platform matches the billing systems I built."


def context(tmp_path: Path, url: str, *, dry_run: bool) -> ApplyContext:
    cv = tmp_path / "cv.pdf"
    cv.write_bytes(b"%PDF-1.4 test")
    job = Job(
        id=1,
        fingerprint="f",
        platform=Platform.LINKEDIN,
        url=url,
        title="Backend Engineer",
        company="Acme",
        description="Payments platform.",
        ats=Ats.EASY_APPLY,
        discovered_at=NOW,
    )
    app = Application(id=1, job_id=1, status=Status.READY, cv_path=cv, created_at=NOW, updated_at=NOW)
    return ApplyContext(application=app, job=job, cv_path=cv, cover_path=None, dry_run=dry_run)


def flow(tmp_path: Path, question: str = "") -> str:
    target = tmp_path / "flow.html"
    target.write_text((FIXTURES / "flow.html").read_text().replace("QUESTION", question))
    return target.as_uri()


def applier(page: Any, ctx: ApplyContext, llm: FakeLLM, **kwargs: Any) -> EasyApplyApplier:
    answerer = Answerer(PROFILE, AnswerBook(), llm).for_job(ctx.job, "")  # type: ignore[arg-type]
    return EasyApplyApplier(page, answerer, pause=0, **kwargs)


async def never(filled: Filled) -> bool:
    raise AssertionError("approve must not be called in dry-run")


# ── browser tests on saved fixtures ──────────────────────────────────────────


async def test_modal_field_detection_runs_in_browser(page: Any, tmp_path: Path) -> None:
    fixture = tmp_path / "field.html"
    fixture.write_text(
        '<div role="dialog"><label for="phone">Phone</label><input id="phone" value="0400000000"></div>'
    )
    await page.goto(fixture.as_uri())
    fields = await lp.detect_modal_fields(page)
    assert fields[0]["label"] == "Phone"


async def test_click_easy_apply_prefers_current_job_button_over_decoy_link(page: Any) -> None:
    await page.goto((FIXTURES / "easy_apply_decoy_link.html").as_uri())
    assert await lp.click_easy_apply(page) is True
    assert page.url.startswith("file:")
    assert await page.get_by_role("dialog").is_visible()


async def test_native_dialog_supports_click_fields_errors_and_scroll(page: Any) -> None:
    await page.goto((FIXTURES / "easy_apply_native_dialog.html").as_uri())
    assert await lp.click_easy_apply(page) is True
    fields = await lp.detect_modal_fields(page)
    errors = await lp.detect_modal_errors(page)
    await lp.scroll_modal_to_bottom(page)
    assert fields[0]["label"] == "Mobile phone number"
    assert "Check this answer" in errors and "invalid: phone" in errors
    assert await page.locator("#scrollable").evaluate("(element) => element.scrollTop") > 0


async def test_review_is_a_next_step_and_aria_submit_is_the_end(page: Any) -> None:
    await page.goto((FIXTURES / "easy_apply_review.html").as_uri())
    action = await lp.advance_or_stop(page)
    assert (action.kind, action.label) == ("next", "review")
    assert await page.evaluate("document.body.dataset.clicked") == "review"
    await page.goto((FIXTURES / "easy_apply_submit_aria.html").as_uri())
    assert (await lp.advance_or_stop(page)).kind == "awaiting_submit"
    await submit_application(page)
    assert await page.evaluate("document.body.dataset.submitted") == "true"


# ── the whole flow ───────────────────────────────────────────────────────────


async def test_dry_run_fills_every_step_and_stops_at_the_send_button(page: Any, tmp_path: Path) -> None:
    ctx = context(tmp_path, flow(tmp_path), dry_run=True)
    llm = FakeLLM()
    easy = applier(page, ctx, llm, shots=tmp_path / "shots")
    outcome = await easy.apply(ctx, never)
    assert outcome.kind == OutcomeKind.DRY_RUN and outcome.filled is not None
    assert outcome.filled.fields == {
        "Mobile phone number": "400111222",
        "Are you legally authorized to work in Australia?": "Yes",
        "Why are you interested in this role?": "Your payments platform matches the billing systems I built.",
    }
    assert [given.source for given in easy.run.answers] == ["rule", "rule", "model"]
    assert list(outcome.filled.sources.values()) == ["rule", "rule", "model"]
    assert "Payments platform." in llm.prompts[0]
    assert outcome.screenshot is not None and outcome.screenshot.exists()
    assert await page.get_by_role("button", name="Submit application").is_visible()  # not pressed


async def test_approved_form_is_sent_and_confirmed(page: Any, tmp_path: Path) -> None:
    ctx = context(tmp_path, flow(tmp_path), dry_run=False)
    seen: list[Filled] = []

    async def yes(filled: Filled) -> bool:
        seen.append(filled)
        return True

    outcome = await applier(page, ctx, FakeLLM()).apply(ctx, yes)
    assert outcome.kind == OutcomeKind.SUBMITTED and len(seen) == 1
    assert "Acme — Backend Engineer" in seen[0].summary


async def test_declined_form_is_not_sent(page: Any, tmp_path: Path) -> None:
    ctx = context(tmp_path, flow(tmp_path), dry_run=False)

    async def no(filled: Filled) -> bool:
        return False

    outcome = await applier(page, ctx, FakeLLM()).apply(ctx, no)
    assert outcome.kind == OutcomeKind.DECLINED
    assert await page.get_by_role("button", name="Submit application").is_visible()


async def test_a_question_only_the_person_answers_stops_a_dry_run(page: Any, tmp_path: Path) -> None:
    ctx = context(tmp_path, flow(tmp_path, GENDER), dry_run=True)
    outcome = await applier(page, ctx, FakeLLM()).apply(ctx, never)
    assert outcome.kind == OutcomeKind.BLOCKED and outcome.blocked is not None
    assert outcome.blocked.reason == BlockReason.MISSING_INFO and "Gender" in outcome.blocked.detail


async def test_a_fixed_answer_from_answers_yaml_is_used(page: Any, tmp_path: Path) -> None:
    ctx = context(tmp_path, flow(tmp_path, GENDER), dry_run=True)
    book = AnswerBook(rules=[AnswerRule(match=["gender"], answer="Female", sensitive=True)])
    easy = EasyApplyApplier(page, Answerer(PROFILE, book, FakeLLM()).for_job(ctx.job, ""), pause=0)  # type: ignore[arg-type]
    outcome = await easy.apply(ctx, never)
    assert outcome.kind == OutcomeKind.DRY_RUN
    assert ("Gender", "Female", "config") in [(g.question, g.answer, g.source) for g in easy.run.answers]


async def test_the_person_can_fill_a_field_and_continue(page: Any, tmp_path: Path) -> None:
    ctx = context(tmp_path, flow(tmp_path, GENDER), dry_run=False)
    asked: list[str] = []

    async def manual(question: str) -> Any:
        asked.append(question)
        await page.select_option("#gender", "Male")  # what the person does in the window
        return "continue"

    async def yes(filled: Filled) -> bool:
        return True

    outcome = await applier(page, ctx, FakeLLM(), manual=manual).apply(ctx, yes)
    assert asked == ["Gender"] and outcome.kind == OutcomeKind.SUBMITTED


async def test_no_easy_apply_reads_the_employer_link(page: Any, tmp_path: Path) -> None:
    job_page = tmp_path / "external.html"
    job_page.write_text(
        '<h1>Engineer</h1><a aria-label="Apply to Engineer on company website" '
        'href="https://boards.greenhouse.io/acme/jobs/1">Apply</a>'
    )
    await page.goto(job_page.as_uri())
    assert await external_apply_url(page) == "https://boards.greenhouse.io/acme/jobs/1"
    ctx = context(tmp_path, job_page.as_uri(), dry_run=True)
    easy = applier(page, ctx, FakeLLM())
    outcome = await easy.apply(ctx, never)
    assert (
        outcome.kind == OutcomeKind.BLOCKED
        and easy.run.external_url == "https://boards.greenhouse.io/acme/jobs/1"
    )
