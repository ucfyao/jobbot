from __future__ import annotations

import json
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.llm.cli_base import Completed
from jobbot.llm.codex_cli import CodexCLI, mcp_overrides, wrap
from jobbot.llm.provider import PdfUnsupported, ProviderError, UsageLimitError
from jobbot.llm.usage import Attempt, LimitWindow, Usage
from tests.llm.conftest import ScriptedRunner, fail, flag, reporter


class Score(BaseModel):
    score: int
    note: str | None = None


def answers(text: str, seen: dict | None = None, said: str = ""):
    """A runner result that writes `text` where codex would put its last message."""

    def write(command: list[str]) -> Completed:
        if seen is not None and "--output-schema" in command:
            seen["schema"] = json.loads(Path(flag(command, "--output-schema")).read_text())
        Path(flag(command, "--output-last-message")).write_text(text)
        return Completed(0, said, "")

    return write


def codex(runner: ScriptedRunner, tmp_path: Path) -> CodexCLI:
    fake_bin = tmp_path / "codex"
    fake_bin.write_text("")
    return CodexCLI(str(fake_bin), runner=runner, retry_wait=0, workdir=tmp_path / "cwd")


async def test_text_call_flags_and_system_wrapping(tmp_path: Path) -> None:
    runner = ScriptedRunner([answers("hello")])
    assert await codex(runner, tmp_path).complete_text("hi", system="rules", model="gpt-x") == "hello"
    call = runner.calls[0]
    assert call.command[1] == "exec" and call.command[-1] == "-"
    assert {"--ephemeral", "--skip-git-repo-check"} <= set(call.command)
    assert flag(call.command, "--sandbox") == "read-only" and "--json" in call.command
    assert flag(call.command, "--model") == "gpt-x"
    assert call.stdin == wrap("rules", "hi")
    assert "<SYSTEM INSTRUCTIONS>\nrules" in call.stdin


def test_wrap_without_system_is_the_prompt() -> None:
    assert wrap("", "hi") == "hi"


async def test_structured_output_uses_a_strict_schema(tmp_path: Path) -> None:
    seen: dict = {}
    runner = ScriptedRunner([answers('{"score": 81, "note": null}', seen)])
    assert (await codex(runner, tmp_path).complete("rate", Score)).score == 81
    schema = seen["schema"]
    assert schema["additionalProperties"] is False
    assert schema["required"] == ["score", "note"]


async def test_bad_json_is_a_provider_error(tmp_path: Path) -> None:
    runner = ScriptedRunner([answers("score is 81")])
    with pytest.raises(ProviderError, match="does not match Score"):
        await codex(runner, tmp_path).complete("rate", Score)


async def test_empty_answer(tmp_path: Path) -> None:
    runner = ScriptedRunner([answers("")])
    with pytest.raises(ProviderError, match="empty"):
        await codex(runner, tmp_path).complete_text("hi")


async def test_usage_limit(tmp_path: Path) -> None:
    runner = ScriptedRunner([fail(stderr="You've hit your usage limit. Try again later.")])
    with pytest.raises(UsageLimitError):
        await codex(runner, tmp_path).complete_text("hi")


def test_mcp_config_becomes_overrides(tmp_path: Path) -> None:
    config = tmp_path / "mcp.json"
    config.write_text(
        json.dumps(
            {
                "mcpServers": {
                    "jobbot-browser": {
                        "command": "/repo/.venv/bin/python",
                        "args": ["-m", "jobbot.mcp.server"],
                        "env": {"JOBBOT_RUN": "42"},
                    }
                }
            }
        )
    )
    assert mcp_overrides(config) == [
        "-c",
        'mcp_servers.jobbot-browser.command="/repo/.venv/bin/python"',
        "-c",
        'mcp_servers.jobbot-browser.args=["-m", "jobbot.mcp.server"]',
        "-c",
        'mcp_servers.jobbot-browser.env={JOBBOT_RUN = "42"}',
    ]


async def test_agent_run_passes_mcp_servers(tmp_path: Path) -> None:
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"jobbot-browser": {"command": "py"}}}))
    runner = ScriptedRunner([answers("finished")])
    out = await codex(runner, tmp_path).run_agent("fill", system="rules", mcp_config=config, allowed_tools=[])
    assert out.output == "finished"
    assert 'mcp_servers.jobbot-browser.command="py"' in runner.calls[0].command


async def test_a_pdf_is_refused_before_codex_starts(tmp_path: Path) -> None:
    runner = ScriptedRunner([])
    with pytest.raises(PdfUnsupported, match="paste the text"):
        await codex(runner, tmp_path).complete("read", Score, pdf=b"%PDF-")
    assert runner.calls == []


def lines(*events: dict) -> str:
    return "\n".join(json.dumps(event) for event in events)


async def test_a_call_says_what_it_used(tmp_path: Path) -> None:
    seen: list[Attempt] = []
    tokens = {"input_tokens": 900, "cached_input_tokens": 700, "output_tokens": 40}
    said = lines({"type": "turn.started"}, {"type": "turn.completed", "usage": tokens})
    provider = codex(ScriptedRunner([answers("hi", said=said), answers("hi")]), tmp_path)
    for _ in range(2):  # the second time it says nothing, and answers all the same
        assert await provider.complete_text("x", report=reporter(seen)) == "hi"
    assert [a.usage for a in seen] == [Usage(200, 700, 40), Usage()]


async def test_only_its_error_is_read_for_a_usage_limit(tmp_path: Path) -> None:
    posting = {"type": "item.completed", "item": {"type": "agent_message", "text": "our usage limit team"}}
    failed = {"type": "turn.failed", "error": {"message": "stream disconnected"}}
    provider = codex(ScriptedRunner([fail(stdout=lines(posting, failed))] * 3), tmp_path)
    with pytest.raises(ProviderError, match="stream disconnected") as raised:
        await provider.complete_text("x")
    assert not isinstance(raised.value, UsageLimitError) and raised.value.short == "stream disconnected"

    failed = {"type": "turn.failed", "error": {"message": "You've hit your usage limit."}}
    with pytest.raises(UsageLimitError):
        await codex(ScriptedRunner([fail(stdout=lines(posting, failed))]), tmp_path).complete_text("x")


SERVER = """#!{python}
import json, sys
print(json.dumps({{"method": "configWarning", "params": {{}}}}), flush=True)
for line in sys.stdin:
    asked = json.loads(line)
    if asked["method"] == "account/rateLimits/read":
        print(json.dumps({{"id": asked["id"], {answer}}}), flush=True)
    elif "id" in asked:
        print(json.dumps({{"id": asked["id"], "result": {{}}}}), flush=True)
"""


def app_server(tmp_path: Path, answer: str) -> CodexCLI:
    binary = tmp_path / "codex"
    binary.write_text(SERVER.format(python=sys.executable, answer=answer))
    binary.chmod(0o755)
    return CodexCLI(str(binary), workdir=tmp_path / "cwd")


@pytest.mark.skipif(sys.platform == "win32", reason="the stand-in is a script")
async def test_the_limits_are_asked_without_a_call(tmp_path: Path) -> None:
    month = '{"usedPercent": 16, "windowDurationMins": 43200, "resetsAt": 1800051915}'
    unnamed = '{"usedPercent": 5}'  # of no known length: left out
    answer = f'"result": {{"rateLimits": {{"primary": {month}, "secondary": {unnamed}}}}}'
    assert await app_server(tmp_path, answer).limits() == [
        LimitWindow(43200, 16, datetime.fromtimestamp(1800051915, UTC))
    ]
    assert await app_server(tmp_path, '"result": {"rateLimits": None}').limits() == []
    with pytest.raises(ProviderError, match="not signed in"):
        await app_server(tmp_path, '"error": {"message": "not signed in"}').limits()
