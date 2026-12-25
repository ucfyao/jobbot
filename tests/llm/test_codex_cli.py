from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.llm.cli_base import Completed
from jobbot.llm.codex_cli import CodexCLI, mcp_overrides, wrap
from jobbot.llm.provider import PdfUnsupported, ProviderError, UsageLimitError
from tests.llm.conftest import ScriptedRunner, fail, flag


class Score(BaseModel):
    score: int
    note: str | None = None


def answers(text: str, seen: dict | None = None):
    """A runner result that writes `text` where codex would put its last message."""

    def write(command: list[str]) -> Completed:
        if seen is not None and "--output-schema" in command:
            seen["schema"] = json.loads(Path(flag(command, "--output-schema")).read_text())
        Path(flag(command, "--output-last-message")).write_text(text)
        return Completed(0, "", "")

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
    assert flag(call.command, "--sandbox") == "read-only"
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
