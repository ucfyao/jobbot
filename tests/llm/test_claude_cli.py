from __future__ import annotations

import asyncio
import base64
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.llm.claude_cli import DEFAULT_SYSTEM, ClaudeCLI
from jobbot.llm.cli_base import Completed
from jobbot.llm.provider import ProviderError, UsageLimitError
from jobbot.llm.usage import Attempt, Usage
from tests.llm.conftest import ScriptedRunner, fail, flag, ok, reporter


class Score(BaseModel):
    score: int
    reason: str


def result(**fields: object) -> str:
    return json.dumps({"type": "result", "subtype": "success", "is_error": False, "num_turns": 1, **fields})


def claude(runner: ScriptedRunner, tmp_path: Path) -> ClaudeCLI:
    fake_bin = tmp_path / "claude"
    fake_bin.write_text("")
    return ClaudeCLI(str(fake_bin), runner=runner, retry_wait=0, workdir=tmp_path / "cwd")


async def test_text_call_is_isolated_from_user_setup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-should-not-be-used")
    runner = ScriptedRunner([ok(result(result=" hello "))])
    text = await claude(runner, tmp_path).complete_text("hi", system="be brief", model="haiku")
    assert text == "hello"
    call = runner.calls[0]
    assert call.stdin == "hi"
    assert flag(call.command, "--setting-sources") == ""
    assert flag(call.command, "--tools") == ""
    assert flag(call.command, "--system-prompt") == "be brief"
    assert flag(call.command, "--model") == "haiku"
    assert flag(call.command, "--output-format") == "stream-json" and "--verbose" in call.command
    assert "--no-session-persistence" in call.command
    assert "ANTHROPIC_API_KEY" not in call.env
    assert call.cwd == tmp_path / "cwd"


async def test_default_system_prompt_replaces_claude_code_prompt(tmp_path: Path) -> None:
    runner = ScriptedRunner([ok(result(result="x"))])
    await claude(runner, tmp_path).complete_text("hi")
    assert flag(runner.calls[0].command, "--system-prompt") == DEFAULT_SYSTEM
    assert "--model" not in runner.calls[0].command


async def test_structured_output(tmp_path: Path) -> None:
    runner = ScriptedRunner(
        [ok(result(result="{}", structured_output={"score": 62, "reason": "seniority gap"}))]
    )
    answer = await claude(runner, tmp_path).complete("rate", Score)
    assert answer == Score(score=62, reason="seniority gap")
    schema = json.loads(flag(runner.calls[0].command, "--json-schema"))
    assert schema["required"] == ["score", "reason"]


async def test_falls_back_to_result_text(tmp_path: Path) -> None:
    runner = ScriptedRunner([ok(result(result='{"score": 5, "reason": "r"}'))])
    assert (await claude(runner, tmp_path).complete("rate", Score)).score == 5


async def test_wrong_shape_is_a_provider_error(tmp_path: Path) -> None:
    runner = ScriptedRunner([ok(result(structured_output={"score": "high"}))])
    with pytest.raises(ProviderError, match="does not match Score"):
        await claude(runner, tmp_path).complete("rate", Score)


async def test_usage_limit_in_result_is_not_retried(tmp_path: Path) -> None:
    runner = ScriptedRunner(
        [
            ok(
                json.dumps(
                    {
                        "type": "result",
                        "is_error": True,
                        "subtype": "success",
                        "result": "Usage limit reached",
                    }
                )
            )
        ]
    )
    with pytest.raises(UsageLimitError):
        await claude(runner, tmp_path).complete_text("hi")
    assert len(runner.calls) == 1


async def test_usage_limit_on_failed_exit(tmp_path: Path) -> None:
    runner = ScriptedRunner([fail(stderr="Claude AI usage limit reached|1734567890")])
    with pytest.raises(UsageLimitError):
        await claude(runner, tmp_path).complete_text("hi")
    assert len(runner.calls) == 1


async def test_failures_are_retried_then_raised(tmp_path: Path) -> None:
    runner = ScriptedRunner([fail(), ProviderError("timed out"), ok(result(result="third time"))])
    assert await claude(runner, tmp_path).complete_text("hi") == "third time"

    runner = ScriptedRunner([fail(stderr="bad"), fail(stderr="bad"), fail(stderr="still bad")])
    with pytest.raises(ProviderError, match="still bad"):
        await claude(runner, tmp_path).complete_text("hi")
    assert len(runner.calls) == 3


async def test_non_json_output(tmp_path: Path) -> None:
    runner = ScriptedRunner([ok("not json")])
    with pytest.raises(ProviderError, match="no result"):
        await claude(runner, tmp_path).complete_text("hi")


async def test_agent_only_gets_the_mcp_tools(tmp_path: Path) -> None:
    config = tmp_path / "mcp.json"
    runner = ScriptedRunner([ok(result(result="finished", num_turns=14))])
    out = await claude(runner, tmp_path).run_agent(
        "fill the form",
        system="rules",
        mcp_config=config,
        allowed_tools=["mcp__jobbot-browser__click", "mcp__jobbot-browser__finish_form"],
    )
    assert out.output == "finished" and out.turns == 14 and out.finished
    command = runner.calls[0].command
    assert "--strict-mcp-config" in command
    assert flag(command, "--mcp-config") == str(config)
    assert flag(command, "--tools") == ""
    assert flag(command, "--allowedTools") == "mcp__jobbot-browser__click,mcp__jobbot-browser__finish_form"


async def test_missing_binary_explains(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    monkeypatch.setenv("PATH", str(tmp_path))
    monkeypatch.delenv("JOBBOT_CLAUDE_BIN", raising=False)
    monkeypatch.setattr("jobbot.llm.cli_base._CANDIDATES", {"claude": []})
    provider = ClaudeCLI(str(tmp_path / "nope"), runner=ScriptedRunner([]))
    with pytest.raises(ProviderError, match="claude CLI not found"):
        await provider.complete_text("hi")


async def test_a_pdf_goes_in_as_a_document_without_any_tool(tmp_path: Path) -> None:
    lines = [
        json.dumps({"type": "system", "subtype": "init"}),
        result(result="{}", structured_output={"score": 7, "reason": "r"}),
    ]
    runner = ScriptedRunner([ok("\n".join(lines) + "\n")])
    answer = await claude(runner, tmp_path).complete("read it", Score, system="s", pdf=b"%PDF-1.7 x")
    assert answer.score == 7
    call = runner.calls[0]
    assert flag(call.command, "--input-format") == "stream-json"
    assert flag(call.command, "--output-format") == "stream-json"
    assert "--verbose" in call.command and flag(call.command, "--tools") == ""
    document, text = json.loads(call.stdin)["message"]["content"]
    assert document["source"]["media_type"] == "application/pdf"
    assert base64.b64decode(document["source"]["data"]) == b"%PDF-1.7 x"
    assert text == {"type": "text", "text": "read it"}


async def test_a_usage_limit_in_a_stream_is_raised(tmp_path: Path) -> None:
    line = json.dumps({"type": "result", "is_error": True, "result": "Usage limit reached"})
    runner = ScriptedRunner([ok('{"type": "system"}\n' + line)])
    with pytest.raises(UsageLimitError):
        await claude(runner, tmp_path).complete("x", Score, pdf=b"%PDF-")


LIMITS = {
    "type": "rate_limit_event",
    "rate_limit_info": {
        "status": "allowed",
        "resetsAt": 1798208400,
        "rateLimitType": "five_hour",
        "unifiedWindows": {
            "five_hour": {"utilization": 0.6, "resetsAt": 1798208400, "status": "allowed"},
            "seven_day": {"utilization": 0.22, "resetsAt": 1798718400, "status": "allowed"},
        },
    },
}  # as claude 2.1.358 said it
TOKENS = {
    "input_tokens": 2,
    "cache_creation_input_tokens": 641,
    "cache_read_input_tokens": 30,
    "output_tokens": 4,
}


def stream(*events: object) -> str:
    return "\n".join(event if isinstance(event, str) else json.dumps(event) for event in events) + "\n"


async def test_a_call_says_what_it_used(tmp_path: Path) -> None:
    seen: list[Attempt] = []
    out = stream({"type": "system"}, LIMITS, result(result="hi", usage=TOKENS))
    await claude(ScriptedRunner([ok(out)]), tmp_path).complete_text("x", report=reporter(seen))
    [done] = seen
    assert done.outcome == "ok" and done.usage == Usage(643, 30, 4, 1)
    assert [(w.minutes, w.used_percent) for w in done.windows] == [(300, 60), (10080, 22)]
    assert done.windows[0].resets_at == datetime.fromtimestamp(1798208400, UTC)


@pytest.mark.parametrize(
    "odd",
    [
        [],
        [{"type": "rate_limit_event"}],
        [{"type": "rate_limit_event", "rate_limit_info": "soon"}],
        [{"type": "rate_limit_event", "rate_limit_info": {"unifiedWindows": {"five_hour": {"resetsAt": 1}}}}],
    ],
)
async def test_what_is_left_out_is_unknown_and_the_call_goes_on(tmp_path: Path, odd: list[object]) -> None:
    seen: list[Attempt] = []
    line = json.dumps({"type": "result", "result": "hi", "usage": {"input_tokens": "many"}})
    provider = claude(ScriptedRunner([ok(stream(*odd, line))]), tmp_path)
    assert await provider.complete_text("x", report=reporter(seen)) == "hi"
    assert seen[0].usage == Usage() and list(seen[0].windows) == []


async def test_an_answer_may_hold_any_line_separator(tmp_path: Path) -> None:
    line = json.dumps({"type": "result", "result": "one\u2028two\x85three"}, ensure_ascii=False)
    assert (
        await claude(ScriptedRunner([ok(line + "\r\n")]), tmp_path).complete_text("x")
        == "one\u2028two\x85three"
    )


async def test_a_refused_call_says_when_it_is_back(tmp_path: Path) -> None:
    refused = {"type": "rate_limit_event", "rate_limit_info": {"status": "rejected", "resetsAt": 1798208400}}
    error = {"type": "result", "is_error": True, "result": "You've hit your session cap"}
    with pytest.raises(UsageLimitError) as raised:
        await claude(ScriptedRunner([fail(stdout=stream(refused, error))]), tmp_path).complete_text("x")
    assert raised.value.resets_at == datetime.fromtimestamp(1798208400, UTC)


async def test_a_posting_about_rate_limits_is_not_a_usage_limit(tmp_path: Path) -> None:
    said = {"type": "assistant", "message": {"content": "You will own our rate limit and usage limit work"}}
    error = {"type": "result", "is_error": True, "result": "API Error: 529 Overloaded"}
    seen: list[Attempt] = []
    runner = ScriptedRunner([fail(stdout=stream(said, LIMITS)), fail(stdout=stream(said, error)), ok("{}")])
    with pytest.raises(ProviderError, match="no result") as raised:
        await claude(runner, tmp_path).complete_text("x", report=reporter(seen))
    assert not isinstance(raised.value, UsageLimitError)
    assert [(a.outcome, a.error) for a in seen] == [
        ("error", "Exited 1"),
        ("error", "API Error: 529 Overloaded"),
        ("error", "Unreadable output"),
    ]


async def test_a_wrong_answer_is_one_failed_call_with_its_tokens(tmp_path: Path) -> None:
    seen: list[Attempt] = []
    runner = ScriptedRunner([ok(result(structured_output={"score": "private words"}, usage=TOKENS))])
    with pytest.raises(ProviderError):
        await claude(runner, tmp_path).complete("rate", Score, report=reporter(seen))
    assert [(a.outcome, a.error, a.usage.output_tokens) for a in seen] == [("error", "Wrong format", 4)]


async def test_a_stopped_call_is_reported(tmp_path: Path) -> None:
    seen: list[Attempt] = []

    def stop(command: list[str]) -> Completed:
        raise asyncio.CancelledError

    with pytest.raises(asyncio.CancelledError):
        await claude(ScriptedRunner([stop]), tmp_path).complete_text("x", report=reporter(seen))
    assert [(a.outcome, a.error) for a in seen] == [("error", "Stopped")]
