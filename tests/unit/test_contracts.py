"""The fakes satisfy the protocols, so later layers can be tested against them."""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.apply.base import Applier, ApplyContext, ApplyOutcome, Approve, OutcomeKind
from jobbot.browser.base import ToolBrowser, ToolResult
from jobbot.domain.models import Job, Platform, RawJob
from jobbot.llm.provider import AgentResult, Provider, ProviderError, UsageLimitError
from jobbot.settings import SearchQuery
from jobbot.sources.base import Source
from tests.fakes import FakeBrowser, FakeProvider, usage_limit


class Answer(BaseModel):
    score: int


def test_fake_provider_is_a_provider() -> None:
    assert isinstance(FakeProvider(), Provider)


def test_fake_browser_is_a_tool_browser() -> None:
    assert isinstance(FakeBrowser(), ToolBrowser)


async def test_fake_provider_replies_in_order() -> None:
    fake = FakeProvider(["hello", {"score": 80}, '{"score": 5}', AgentResult(output="done", turns=7)])
    assert await fake.complete_text("hi") == "hello"
    assert (await fake.complete("rate", Answer)).score == 80
    assert (await fake.complete("rate", Answer)).score == 5
    result = await fake.run_agent("fill", system="", mcp_config=Path("m.json"), allowed_tools=[], max_turns=5)
    assert result.turns == 7
    assert [c.kind for c in fake.calls] == ["text", "json", "json", "agent"]


async def test_fake_provider_errors() -> None:
    with pytest.raises(UsageLimitError):
        await FakeProvider([usage_limit()]).complete_text("x")
    with pytest.raises(ProviderError):
        await FakeProvider([{"wrong": 1}]).complete("x", Answer)


async def test_fake_browser_scripts_and_records() -> None:
    browser = FakeBrowser({"snapshot": [ToolResult(text="form")]})
    assert (await browser.call("snapshot", {})).text == "form"
    assert (await browser.call("snapshot", {})).text == "ok"
    await browser.call("navigate", {"url": "https://jobs.lever.co/acme/1/apply"})
    assert await browser.url() == "https://jobs.lever.co/acme/1/apply"


class StubSource:
    name = "stub"

    async def search(self, query: SearchQuery, *, limit: int) -> list[RawJob]:
        return [
            RawJob(source="stub", source_id="1", platform=Platform.MANUAL, url="u", title="t", company="c")
        ]


class StubApplier:
    name = "stub"

    def can_handle(self, job: Job) -> bool:
        return True

    async def apply(self, ctx: ApplyContext, approve: Approve) -> ApplyOutcome:
        return ApplyOutcome(kind=OutcomeKind.DRY_RUN)


def test_protocols_are_structural() -> None:
    assert isinstance(StubSource(), Source)
    assert isinstance(StubApplier(), Applier)
