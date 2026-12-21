from __future__ import annotations

import asyncio
import os
from pathlib import Path

import pytest

from jobbot.llm.cli_base import is_usage_limit, resolve_bin, run_process
from jobbot.llm.provider import ProviderError


async def test_run_process_feeds_stdin(tmp_path: Path) -> None:
    done = await run_process(["/bin/cat"], "hello", dict(os.environ), tmp_path, 10)
    assert done.returncode == 0 and done.stdout == "hello"


async def test_run_process_kills_on_timeout(tmp_path: Path) -> None:
    with pytest.raises(ProviderError, match="timed out"):
        await run_process(["/bin/sleep", "5"], "", dict(os.environ), tmp_path, 0.2)


def test_resolve_prefers_override(tmp_path: Path) -> None:
    binary = tmp_path / "claude"
    binary.write_text("")
    assert resolve_bin("claude", str(binary)) == str(binary)


def test_resolve_env_override(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    binary = tmp_path / "codex"
    binary.write_text("")
    monkeypatch.setenv("JOBBOT_CODEX_BIN", str(binary))
    assert resolve_bin("codex", "/does/not/exist") == str(binary)


@pytest.mark.parametrize(
    ("text", "limited"),
    [
        ("Claude AI usage limit reached|1734567890", True),
        ("You've hit your usage limit.", True),
        ("Rate limit exceeded", True),
        ("Error: invalid model", False),
    ],
)
def test_usage_limit_detection(text: str, limited: bool) -> None:
    assert is_usage_limit(text) is limited


async def test_run_process_leaves_nothing_behind_when_stopped(tmp_path: Path) -> None:
    pid = tmp_path / "pid"
    command = ["/bin/sh", "-c", f"echo $$ > {pid}; exec sleep 30"]
    going = asyncio.create_task(run_process(command, "", dict(os.environ), tmp_path, 30))
    while not (pid.is_file() and pid.read_text().strip()):
        await asyncio.sleep(0.01)
    going.cancel()
    with pytest.raises(asyncio.CancelledError):
        await going
    with pytest.raises(ProcessLookupError):
        os.kill(int(pid.read_text()), 0)


async def test_a_stop_does_not_wait_for_what_the_cli_started(tmp_path: Path) -> None:
    pid = tmp_path / "pid"
    command = ["/bin/sh", "-c", f"sleep 30 & echo $! > {pid}; wait"]
    going = asyncio.create_task(run_process(command, "", dict(os.environ), tmp_path, 30))
    while not (pid.is_file() and pid.read_text().strip()):
        await asyncio.sleep(0.01)
    going.cancel()
    with pytest.raises(asyncio.CancelledError):
        async with asyncio.timeout(5):
            await going
