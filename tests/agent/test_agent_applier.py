"""The agent applier end to end, with a scripted agent in place of the claude CLI.

The script reads the MCP config the applier wrote, starts jobbot-browser's tools from it exactly as the
CLI would (over CDP, on the applier's browser), and fills the fixture form.
"""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from jobbot.apply.agent import AFTER_SEND, AgentApplier
from jobbot.apply.answers import AnswerBook, AnswerRule
from jobbot.apply.base import ApplyContext, Filled, OutcomeKind
from jobbot.apply.router import Sites
from jobbot.browser.chrome import open_agent_browser
from jobbot.domain.models import Application, Ats, BlockReason, CandidateProfile, Job, Platform, Status
from jobbot.llm.provider import AgentResult
from jobbot.mcp.plugins.loader import load_plugins
from jobbot.mcp.server import AgentConfig, build
from jobbot.mcp.tools import FinishReport, FormTools

pytestmark = [pytest.mark.browser, pytest.mark.usefixtures("quick_waits")]
FORM = Path(__file__).resolve().parents[1] / "fixtures" / "agent" / "form.html"
NOW = datetime(2026, 12, 19, tzinfo=UTC)
PROFILE = CandidateProfile.model_validate(
    {
        "personal": {
            "first_name": "Alex",
            "last_name": "Example",
            "email": "alex@example.com",
            "location": "Sydney, NSW",
        }
    }
)
Script = Callable[[FormTools, str], Awaitable[None]]


class Quota:
    def check(self, stage: str) -> None:
        assert stage == "apply"


class ScriptedAgent:
    """Stands in for LLM.run_agent: each call plays the next script on the real tools."""

    def __init__(self, *scripts: Script) -> None:
        self.scripts = list(scripts)
        self.calls: list[dict[str, Any]] = []
        self.quota = Quota()

    async def run_agent(
        self, stage: str, task: str, *, system: str, mcp_config: Path, allowed_tools: list[str]
    ) -> AgentResult:
        spec = json.loads(mcp_config.read_text())["mcpServers"]["jobbot-browser"]
        config = AgentConfig.model_validate_json(Path(spec["args"][-1]).read_text())
        self.calls.append(
            {"stage": stage, "task": task, "system": system, "tools": allowed_tools, "spec": spec}
        )
        _, tools = build(config)
        await self.scripts.pop(0)(tools, task)
        return AgentResult(output="done", turns=tools.guard.steps)


async def fill(tools: FormTools, task: str) -> None:
    cv = task.split("The CV file to upload: ", 1)[1].splitlines()[0]
    await tools.snapshot()
    await tools.type("#first_name", "Alex")
    await tools.type("#email", "alex@example.com")
    await tools.upload_files("[aria-labelledby='upload-label-resume'] button", [cv])
    await tools.click("#consent")
    await tools.finish_form(
        FinishReport(
            status="ready",
            summary="First Name: Alex; Email: alex@example.com",
            submit_selector="#send",
            fields={"First Name": "Alex", "Email": "alex@example.com"},
        )
    )


def context(tmp_path: Path, url: str, *, dry_run: bool) -> ApplyContext:
    folder = tmp_path / "out"
    folder.mkdir(exist_ok=True)
    cv = folder / "cv.pdf"
    cv.write_bytes(b"%PDF-1.4 test")
    (folder / "cv.txt").write_text("ALEX EXAMPLE\nBackend engineer, 6 years of Python.")
    job = Job(
        id=1,
        fingerprint="f",
        platform=Platform.INDEED,
        url=url,
        apply_url=url,
        title="Backend Engineer",
        company="Acme",
        ats=Ats.GREENHOUSE,
        discovered_at=NOW,
    )
    app = Application(id=7, job_id=1, status=Status.READY, cv_path=cv, created_at=NOW, updated_at=NOW)
    return ApplyContext(application=app, job=job, cv_path=cv, cover_path=None, dry_run=dry_run)


def applier(tmp_path: Path, agent: ScriptedAgent, book: AnswerBook | None = None) -> AgentApplier:
    return AgentApplier(
        agent,
        PROFILE,
        book or AnswerBook(rules=[AnswerRule(match=["salary"], answer="140000")]),
        plugins=load_plugins(),
        sites=Sites(blocked_sso=["accounts.google.com"]),
        profile_dir=tmp_path / "profile",
        traces=tmp_path / "traces",
        browser=lambda folder: open_agent_browser(folder, headless=True),
        cover_text="Dear Acme,\n\nI built billing.",
    )


async def never(filled: Filled) -> bool:
    raise AssertionError("approve must not be called in a dry run")


def test_each_answer_says_where_it_came_from(tmp_path: Path) -> None:
    easy = applier(tmp_path, ScriptedAgent(fill))
    assert easy.source_of("140 000") != "rule" and easy.source_of(" 140000 ") == "rule"  # answers.yaml
    assert easy.source_of("alex@example.com") == "config" and easy.source_of("Alex") == "config"  # profile
    assert easy.source_of("LinkedIn") == "agent" and easy.source_of("") == "agent"  # its own, to check


async def test_dry_run_fills_the_form_and_sends_nothing(tmp_path: Path) -> None:
    agent = ScriptedAgent(fill)
    ctx = context(tmp_path, FORM.as_uri(), dry_run=True)
    easy = applier(
        tmp_path,
        agent,
        AnswerBook(rules=[AnswerRule(match=["salary"], answer="140000")], account_password="hunter2-secret"),
    )
    outcome = await easy.apply(ctx, never)
    assert outcome.kind == OutcomeKind.DRY_RUN and outcome.filled is not None
    assert outcome.filled.submit_selector == "#send" and outcome.filled.steps == 5
    assert [(g.question, g.source) for g in easy.run.answers] == [
        ("First Name", "config"),
        ("Email", "config"),
    ]
    call = agent.calls[0]
    assert call["stage"] == "apply" and call["tools"] == ["mcp__jobbot-browser"]
    assert call["spec"]["args"][:2] == ["-m", "jobbot.mcp.server"]
    assert "Do not send the application yourself" in call["system"]
    assert "A field that makes you choose" in call["system"]  # menus plugin, for every form
    task = call["task"]
    assert "6 years of Python" in task and "salary: 140000" in task and "location: Sydney, NSW" in task
    assert (
        "account password, for an account on this site: hunter2-secret" in task and "I built billing." in task
    )
    trace_dir = outcome.trace_dir
    assert (
        trace_dir is not None and not (trace_dir / "agent.json").exists()
    )  # the password is not left on disk
    assert "hunter2-secret" not in (trace_dir / "trace.jsonl").read_text()
    assert outcome.screenshot is not None and outcome.screenshot.exists()


async def test_approved_form_is_sent_by_code_and_confirmed(tmp_path: Path) -> None:
    agent = ScriptedAgent(fill)
    seen: list[Filled] = []

    async def yes(filled: Filled) -> bool:
        seen.append(filled)
        return True

    outcome = await applier(tmp_path, agent).apply(context(tmp_path, FORM.as_uri(), dry_run=False), yes)
    assert outcome.kind == OutcomeKind.SUBMITTED and "confirmed" in outcome.evidence
    assert len(seen) == 1 and "Acme — Backend Engineer" in seen[0].summary
    assert len(agent.calls) == 1  # the page confirmed it: no second call


async def test_a_long_summary_is_kept_and_cut_only_between_words(tmp_path: Path) -> None:
    async def summary(text: str) -> str:
        async def talks(tools: FormTools, task: str) -> None:
            await tools.finish_form(FinishReport(status="ready", summary=text, submit_selector="#send"))

        ctx = context(tmp_path, FORM.as_uri(), dry_run=True)
        outcome = await applier(tmp_path, ScriptedAgent(talks)).apply(ctx, never)
        assert outcome.filled is not None
        return outcome.filled.summary

    said = "Please check the pronouns. " * 20  # 540 characters
    assert (await summary(said)).endswith(said.strip())
    assert (await summary("pronouns " * 500)).endswith("pronouns…")


async def test_declined_form_is_not_sent(tmp_path: Path) -> None:
    async def no(filled: Filled) -> bool:
        return False

    outcome = await applier(tmp_path, ScriptedAgent(fill)).apply(
        context(tmp_path, FORM.as_uri(), dry_run=False), no
    )
    assert outcome.kind == OutcomeKind.DECLINED


async def test_a_form_in_steps_goes_back_to_the_agent_after_each_send(tmp_path: Path) -> None:
    async def step_two(tools: FormTools, task: str) -> None:
        assert AFTER_SEND in task
        assert "Step 2" in await tools.snapshot()
        await tools.type("#pronouns", "prefer not to say")
        await tools.finish_form(
            FinishReport(status="ready", summary="step 2", submit_selector="#send2", fields={"Pronouns": "-"})
        )

    async def yes(filled: Filled) -> bool:
        return True

    agent = ScriptedAgent(fill, step_two)
    easy = applier(tmp_path, agent)
    outcome = await easy.apply(context(tmp_path, FORM.as_uri() + "?steps=2", dry_run=False), yes)
    assert outcome.kind == OutcomeKind.SUBMITTED and len(agent.calls) == 2
    assert "Pronouns" in [given.question for given in easy.run.answers]


async def test_a_blocked_report_names_the_reason(tmp_path: Path) -> None:
    async def blocked(tools: FormTools, task: str) -> None:
        await tools.finish_form(
            FinishReport(status="blocked", blocked_by="missing_info", summary="Tax file number is required")
        )

    outcome = await applier(tmp_path, ScriptedAgent(blocked)).apply(
        context(tmp_path, FORM.as_uri(), dry_run=True), never
    )
    assert outcome.kind == OutcomeKind.BLOCKED and outcome.blocked is not None
    assert outcome.blocked.reason == BlockReason.MISSING_INFO and "Tax file number" in outcome.blocked.detail


async def test_an_agent_that_never_reports_is_blocked(tmp_path: Path) -> None:
    async def silent(tools: FormTools, task: str) -> None:
        await tools.snapshot()

    outcome = await applier(tmp_path, ScriptedAgent(silent)).apply(
        context(tmp_path, FORM.as_uri(), dry_run=True), never
    )
    assert outcome.kind == OutcomeKind.BLOCKED and outcome.blocked is not None
    assert "without finish_form" in outcome.blocked.detail


def test_a_site_plugin_leads_to_the_forms_own_page(tmp_path: Path) -> None:
    job = context(tmp_path, "https://jobs.lever.co/acme/123", dry_run=True).job
    assert applier(tmp_path, ScriptedAgent()).form_url(job) == "https://jobs.lever.co/acme/123/apply"
