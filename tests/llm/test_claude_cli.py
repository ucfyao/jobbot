from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.llm.claude_cli import DEFAULT_SYSTEM, ClaudeCLI
from jobbot.llm.provider import ProviderError, UsageLimitError
from tests.llm.conftest import ScriptedRunner, fail, flag, ok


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
    assert flag(call.command, "--output-format") == "json"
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
        [ok(json.dumps({"is_error": True, "subtype": "success", "result": "Usage limit reached"}))]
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
    with pytest.raises(ProviderError, match="non-JSON"):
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
