from __future__ import annotations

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
