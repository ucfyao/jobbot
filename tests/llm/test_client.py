from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.db import repo, usage
from jobbot.domain.models import Platform, RawJob
from jobbot.llm.cache import Cache
from jobbot.llm.claude_cli import ClaudeCLI
from jobbot.llm.client import LLM, build_providers, model_for
from jobbot.llm.codex_cli import CodexCLI
from jobbot.llm.provider import AgentResult, ProviderError, UsageLimitError
from jobbot.llm.quota import QuotaExceeded
from jobbot.llm.usage import LimitWindow, calls_for
from jobbot.settings import ModelSettings, ProviderSettings, Settings
from tests.fakes import FakeProvider, usage_limit
from tests.llm.conftest import ScriptedRunner, fail


class Score(BaseModel):
    score: int


def make(
    conn: sqlite3.Connection,
    tmp_path: Path,
    claude: FakeProvider,
    codex: FakeProvider | None = None,
    cap: int = 5,
) -> LLM:
    settings = Settings(
        models={
            "score_jobs": ModelSettings(model="sonnet", calls_a_day=cap),
            "tailor_cvs": ModelSettings(provider="codex", model="gpt-x", calls_a_day=cap),
            "fill_in_forms": ModelSettings(calls_a_day=cap),
        },
    )
    providers = {"claude": claude, "codex": codex or FakeProvider()}
    return LLM(settings, conn, providers=providers, cache=Cache(tmp_path / "cache"))  # type: ignore[arg-type]


def calls_today(llm: LLM, stage: str) -> int:
    return repo.quota_used(llm.quota.conn, llm.quota.day, stage)["calls"]


async def test_routes_stage_to_provider_and_model(conn: sqlite3.Connection, tmp_path: Path) -> None:
    claude, codex = FakeProvider([{"score": 80}]), FakeProvider(["draft text"])
    llm = make(conn, tmp_path, claude, codex)
    assert (await llm.complete("score_jobs", "rate", Score)).score == 80
    assert await llm.complete_text("tailor_cvs", "write") == "draft text"
    assert claude.calls[0].model == "sonnet"
    assert codex.calls[0].model == "gpt-x"
    assert calls_today(llm, "score_jobs") == 1 and calls_today(llm, "tailor_cvs") == 1


@pytest.mark.parametrize(
    ("provider", "model", "used"),
    [
        ("claude", "sonnet", "sonnet"),
        ("codex", "sonnet", None),  # kept from before the provider was changed
        ("codex", "claude-opus-5-6", None),
        ("codex", "gpt-x", "gpt-x"),
        ("claude", "gpt-x", None),
        ("claude", "my-own-alias", "my-own-alias"),
        ("codex", None, None),
    ],
)
def test_a_model_of_the_other_program_is_not_passed_on(
    provider: str, model: str | None, used: str | None
) -> None:
    assert model_for(provider, model) == used


async def test_a_call_without_a_model_uses_the_default_one(conn: sqlite3.Connection, tmp_path: Path) -> None:
    claude = FakeProvider(["ok"])
    llm = make(conn, tmp_path, claude)
    await llm.complete_text("read_replies", "read")
    assert claude.calls[0].model == "sonnet"


@pytest.mark.parametrize(
    ("default", "call", "used"),
    [
        ("claude", ModelSettings(), ("claude", "sonnet")),
        ("claude", ModelSettings(model="haiku"), ("claude", "haiku")),
        ("claude", ModelSettings(provider="codex"), ("codex", None)),  # its own default, not sonnet
        ("claude", ModelSettings(provider="codex", model="opus"), ("codex", None)),
        ("codex", ModelSettings(), ("codex", "gpt-x")),
        ("codex", ModelSettings(model="opus"), ("codex", "gpt-x")),  # a model of the other program
        ("codex", ModelSettings(provider="codex"), ("codex", None)),  # said so: not the usual one
        ("codex", ModelSettings(provider="claude"), ("claude", None)),
        ("codex", ModelSettings(provider="claude", model="gpt-x"), ("claude", None)),
        ("claude", ModelSettings(model=""), ("claude", "sonnet")),
    ],
)
def test_the_model_of_a_call(
    conn: sqlite3.Connection, tmp_path: Path, default: str, call: ModelSettings, used: tuple[str, str | None]
) -> None:
    usual = ModelSettings.model_validate(
        {"provider": default, "model": "sonnet" if default == "claude" else "gpt-x"}
    )
    settings = Settings(models={"default": usual, "tailor_cvs": call})
    providers = {"claude": FakeProvider(), "codex": FakeProvider()}
    llm = LLM(settings, conn, providers=providers, cache=Cache(tmp_path))  # type: ignore[arg-type]
    provider, model = llm.route("tailor_cvs")
    assert (provider, model) == (providers[used[0]], used[1])


async def test_cache_hit_costs_no_call(conn: sqlite3.Connection, tmp_path: Path) -> None:
    claude = FakeProvider([{"score": 80}])
    llm = make(conn, tmp_path, claude)
    first = await llm.complete("score_jobs", "rate this", Score, system="s")
    second = await llm.complete("score_jobs", "rate this", Score, system="s")
    assert first == second and len(claude.calls) == 1
    assert calls_today(llm, "score_jobs") == 1


async def test_different_prompt_or_system_is_not_a_hit(conn: sqlite3.Connection, tmp_path: Path) -> None:
    claude = FakeProvider([{"score": 1}, {"score": 2}, {"score": 3}])
    llm = make(conn, tmp_path, claude)
    await llm.complete("score_jobs", "a", Score)
    await llm.complete("score_jobs", "b", Score)
    await llm.complete("score_jobs", "a", Score, system="other")
    assert len(claude.calls) == 3


async def test_cache_can_be_bypassed(conn: sqlite3.Connection, tmp_path: Path) -> None:
    claude = FakeProvider(["one", "two"])
    llm = make(conn, tmp_path, claude)
    assert await llm.complete_text("score_jobs", "x", use_cache=False) == "one"
    assert await llm.complete_text("score_jobs", "x", use_cache=False) == "two"


async def test_cap_stops_before_calling(conn: sqlite3.Connection, tmp_path: Path) -> None:
    claude = FakeProvider(["a", "b"])
    llm = make(conn, tmp_path, claude, cap=1)
    await llm.complete_text("score_jobs", "1")
    with pytest.raises(QuotaExceeded):
        await llm.complete_text("score_jobs", "2")
    assert len(claude.calls) == 1


async def test_usage_limit_is_recorded_and_pauses_the_day(conn: sqlite3.Connection, tmp_path: Path) -> None:
    claude = FakeProvider([usage_limit()])
    llm = make(conn, tmp_path, claude)
    with pytest.raises(UsageLimitError):
        await llm.complete("score_jobs", "rate", Score)
    assert repo.quota_used(conn, llm.quota.day)["limit_hit"] == 1
    with pytest.raises(QuotaExceeded, match="Fake limit reached, back at"):
        await llm.complete_text("write_cover_letters", "anything")


async def test_agent_runs_are_counted_with_turns_and_never_cached(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    claude = FakeProvider([AgentResult(output="done", turns=12), AgentResult(output="done", turns=8)])
    llm = make(conn, tmp_path, claude)
    for _ in range(2):
        await llm.run_agent(
            "fill_in_forms", "fill", system="rules", mcp_config=tmp_path / "m.json", allowed_tools=["t"]
        )
    assert len(claude.calls) == 2
    assert repo.quota_used(conn, llm.quota.day, "fill_in_forms") == {"calls": 2, "turns": 20, "limit_hit": 0}


def test_build_providers_uses_settings(tmp_path: Path) -> None:
    settings = Settings(providers=ProviderSettings(claude_bin="/x/claude", timeout_s=42))
    providers = build_providers(settings)
    assert isinstance(providers["claude"], ClaudeCLI) and isinstance(providers["codex"], CodexCLI)
    assert providers["claude"].timeout == 42


async def test_a_pdf_reaches_the_provider_and_is_never_cached(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    claude = FakeProvider([{"score": 1}, {"score": 2}])
    llm = make(conn, tmp_path, claude)
    assert (await llm.complete("read_your_cv", "p", Score, pdf=b"%PDF-1")).score == 1
    assert (await llm.complete("read_your_cv", "p", Score, pdf=b"%PDF-1")).score == 2
    assert claude.calls[0].extra["pdf"] == b"%PDF-1"
    assert not list((tmp_path / "cache").rglob("*.json"))


def limited(conn: sqlite3.Connection, tmp_path: Path, claude: FakeProvider, codex: FakeProvider) -> LLM:
    """`score` on claude, `draft` on codex, under their own names."""
    claude.name, codex.name = "claude", "codex"
    return make(conn, tmp_path, claude, codex)


async def test_a_limit_of_one_program_leaves_the_other(conn: sqlite3.Connection, tmp_path: Path) -> None:
    llm = limited(conn, tmp_path, FakeProvider([usage_limit()]), FakeProvider(["a cv"]))
    with pytest.raises(UsageLimitError):
        await llm.complete_text("score_jobs", "rate")
    with pytest.raises(QuotaExceeded, match="Claude limit reached"):
        llm.check("fill_in_forms")
    assert await llm.complete_text("tailor_cvs", "write") == "a cv"


async def test_a_program_at_its_limit_is_asked_when_it_is_back(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    codex = FakeProvider([usage_limit()])
    back = datetime.now(UTC).replace(microsecond=0) + timedelta(days=9)
    codex.windows = [LimitWindow(43200, 100, back)]
    llm = limited(conn, tmp_path, FakeProvider(), codex)
    with pytest.raises(UsageLimitError):
        await llm.complete_text("tailor_cvs", "write")
    assert usage.stopped_until(conn, "codex", datetime.now(UTC)) == back


async def test_every_real_call_is_kept_without_its_words(conn: sqlite3.Connection, tmp_path: Path) -> None:
    replies = [ProviderError("secret answer", short="Wrong format"), "secret answer"]
    llm = limited(conn, tmp_path, FakeProvider(replies), FakeProvider())
    with pytest.raises(ProviderError):
        await llm.complete_text("score_jobs", "secret prompt")
    for _ in range(2):  # the second time from the cache
        await llm.complete_text("score_jobs", "secret prompt")
    rows = [dict(row) for row in usage.recent_calls(conn)]
    assert [(r["outcome"], r["error"], r["model"]) for r in rows] == [
        ("ok", "", "sonnet"),
        ("error", "Wrong format", "sonnet"),
    ]
    assert "secret" not in str(rows) and calls_today(llm, "score_jobs") == 2


async def test_retries_count_and_stop_at_the_cap(conn: sqlite3.Connection, tmp_path: Path) -> None:
    binary = tmp_path / "claude"
    binary.write_text("")
    runner = ScriptedRunner([fail(), fail(), fail()])
    cli = ClaudeCLI(str(binary), runner=runner, retry_wait=0, workdir=tmp_path / "cwd")
    llm = make(conn, tmp_path, cli, cap=2)  # type: ignore[arg-type]
    with pytest.raises(ProviderError, match="exited 1"):
        await llm.complete_text("score_jobs", "rate")
    assert len(runner.calls) == 2 and calls_today(llm, "score_jobs") == 2


async def test_a_call_is_kept_with_its_application(conn: sqlite3.Connection, tmp_path: Path) -> None:
    job, _ = repo.add_discovered(
        conn, RawJob(source="s", source_id="1", platform=Platform.MANUAL, url="u", title="t", company="c")
    )
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    llm = make(conn, tmp_path, FakeProvider(["a", "b"]))
    with calls_for(app.id):
        await llm.complete_text("score_jobs", "1")
    await llm.complete_text("score_jobs", "2")
    assert [row["application_id"] for row in usage.recent_calls(conn)] == [None, app.id]
