from __future__ import annotations

import asyncio
import os
import subprocess
import sys
from pathlib import Path

import pytest

from jobbot.llm import cli_base
from jobbot.llm.cli_base import is_usage_limit, resolve_bin, run_process
from jobbot.llm.provider import ProviderError


async def test_run_process_feeds_stdin(tmp_path: Path) -> None:
    echo = [sys.executable, "-c", "import sys; sys.stdout.write(sys.stdin.read())"]
    done = await run_process(echo, "hello", dict(os.environ), tmp_path, 10)
    assert done.returncode == 0 and done.stdout == "hello"


async def test_run_process_kills_on_timeout(tmp_path: Path) -> None:
    with pytest.raises(ProviderError, match="timed out"):
        await run_process(
            [sys.executable, "-c", "import time; time.sleep(5)"], "", dict(os.environ), tmp_path, 0.2
        )


async def test_on_windows_a_cli_is_ended_with_everything_it_started(monkeypatch: pytest.MonkeyPatch) -> None:
    """Windows has no process groups: taskkill /T ends the CLI and the processes under it."""
    started: list[tuple[str, ...]] = []

    class Ended:
        async def wait(self) -> int:
            return 0

    class Cli(Ended):
        pid = 4321
        killed = False

        def kill(self) -> None:
            self.killed = True

    async def start(*command: str, **_: object) -> Ended:
        started.append(command)
        return Ended()

    monkeypatch.setattr(cli_base, "WINDOWS", True)
    monkeypatch.setattr(cli_base.asyncio, "create_subprocess_exec", start)
    cli = Cli()
    await cli_base._kill(cli)  # pyright: ignore[reportPrivateUsage, reportArgumentType]
    assert started == [("taskkill", "/T", "/F", "/PID", "4321")] and cli.killed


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


def _alive(pid: int) -> bool:
    """Whether a process still runs. On Windows `os.kill(pid, 0)` would end it, so tasklist is asked."""
    if sys.platform == "win32":
        listed = subprocess.run(
            ["tasklist", "/FI", f"PID eq {pid}", "/NH"], capture_output=True, text=True, check=False
        )
        return str(pid) in listed.stdout
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


async def _started(going: asyncio.Task[object], pid: Path) -> int:
    while not (pid.is_file() and pid.read_text().strip()):
        if going.done():  # it could not start: say why rather than wait for ever
            going.result()
        await asyncio.sleep(0.01)
    return int(pid.read_text())


async def test_run_process_leaves_nothing_behind_when_stopped(tmp_path: Path) -> None:
    pid = tmp_path / "pid"
    script = "import os, sys, time; open(sys.argv[1], 'w').write(str(os.getpid())); time.sleep(30)"
    command = [sys.executable, "-c", script, str(pid)]
    going = asyncio.create_task(run_process(command, "", dict(os.environ), tmp_path, 30))
    cli = await _started(going, pid)
    going.cancel()
    with pytest.raises(asyncio.CancelledError):
        await going
    assert not _alive(cli)


async def test_a_stop_does_not_wait_for_what_the_cli_started(tmp_path: Path) -> None:
    """What the CLI started is ended with it, and a stop does not wait for it to end by itself."""
    pid = tmp_path / "pid"
    script = (
        "import subprocess, sys; "
        "child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)']); "
        "open(sys.argv[1], 'w').write(str(child.pid)); child.wait()"
    )
    command = [sys.executable, "-c", script, str(pid)]
    going = asyncio.create_task(run_process(command, "", dict(os.environ), tmp_path, 30))
    child = await _started(going, pid)
    going.cancel()
    with pytest.raises(asyncio.CancelledError):
        async with asyncio.timeout(5):
            await going
    async with asyncio.timeout(5):
        while _alive(child):
            await asyncio.sleep(0.05)
