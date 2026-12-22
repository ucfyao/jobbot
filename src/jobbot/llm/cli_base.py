"""What the claude and codex providers share: finding the binary, running it, spotting usage limits.

Includes the absolute-path fallbacks that launchd needs
(its PATH is only /usr/bin:/bin, so `shutil.which` finds nothing there), and where the installers put
them on Windows.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import shutil
import signal
import sys
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path

from jobbot.llm.provider import ProviderError, UsageLimitError

_CANDIDATES: dict[str, list[Path]] = {
    "claude": [
        Path.home() / ".local/bin/claude",
        Path.home() / ".claude/local/claude",
        Path("/opt/homebrew/bin/claude"),
        Path("/usr/local/bin/claude"),
        Path.home() / ".local/bin/claude.exe",  # Windows: the native installer
    ],
    "codex": [
        Path.home() / ".local/bin/codex",
        Path("/opt/homebrew/bin/codex"),
        Path("/usr/local/bin/codex"),
        Path("/Applications/Codex.app/Contents/Resources/codex"),
        Path.home() / ".local/bin/codex.exe",  # Windows
    ],
}

_LIMIT_PHRASES = ("usage limit", "session limit", "rate limit", "limit reached", "out of credits")


def resolve_bin(name: str, override: str | None = None) -> str:
    """The CLI's path: the configured override, then PATH, then the usual install locations."""
    env_override = os.environ.get(f"JOBBOT_{name.upper()}_BIN")
    for candidate in (override, env_override):
        if candidate and Path(candidate).expanduser().exists():
            return str(Path(candidate).expanduser())
    found = shutil.which(name)
    if found:
        return found
    for path in _CANDIDATES.get(name, []):
        if path.exists():
            return str(path)
    looked = ", ".join(str(p) for p in _CANDIDATES.get(name, []))
    raise ProviderError(
        f"{name} CLI not found (checked settings, $JOBBOT_{name.upper()}_BIN, PATH, {looked}). "
        f"Install it or set providers.{name}_bin in settings.yaml."
    )


def is_usage_limit(text: str) -> bool:
    lowered = text.lower()
    return any(phrase in lowered for phrase in _LIMIT_PHRASES)


@dataclass(frozen=True)
class Completed:
    returncode: int
    stdout: str
    stderr: str


Runner = Callable[[list[str], str, dict[str, str], Path, float], Awaitable[Completed]]


WINDOWS = sys.platform == "win32"


async def _kill(process: asyncio.subprocess.Process) -> None:
    """End a CLI and everything it started: a child left behind would hold its output open, and the wait."""
    if WINDOWS:  # no process groups: taskkill ends the tree under it
        ending = await asyncio.create_subprocess_exec(
            "taskkill", "/T", "/F", "/PID", str(process.pid),
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )  # fmt: skip
        await ending.wait()
        with contextlib.suppress(ProcessLookupError):
            process.kill()  # in case taskkill could not
    else:
        with contextlib.suppress(ProcessLookupError, PermissionError):  # ended already (macOS: EPERM)
            os.killpg(process.pid, signal.SIGKILL)  # pyright: ignore[reportAttributeAccessIssue]
    await process.wait()


async def run_process(
    command: list[str], stdin: str, env: dict[str, str], cwd: Path, timeout: float
) -> Completed:
    """Run a CLI with `stdin` as input. Raises ProviderError on timeout (the process is killed)."""
    process = await asyncio.create_subprocess_exec(
        *command,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env=env,
        cwd=cwd,
        process_group=None if WINDOWS else 0,  # its own group, so that ending it also ends what it started
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(stdin.encode()), timeout=timeout)
    except TimeoutError as error:
        await _kill(process)
        raise ProviderError(f"{Path(command[0]).name} timed out after {timeout:.0f}s") from error
    except asyncio.CancelledError:  # the run was stopped: do not leave the model working
        await _kill(process)
        raise
    return Completed(process.returncode or 0, out.decode(errors="replace"), err.decode(errors="replace"))


class CLIProvider:
    """Retry loop and environment shared by both CLIs. Subclasses build commands and parse output."""

    name = "cli"

    def __init__(
        self,
        binary: str | None = None,
        *,
        timeout: float = 600,
        retries: int = 2,
        workdir: Path | None = None,
        runner: Runner | None = None,
        retry_wait: float = 5,
    ) -> None:
        self._binary = binary
        self.timeout = timeout
        self.retries = retries
        self.workdir = workdir
        self.runner: Runner = runner or run_process
        self.retry_wait = retry_wait

    @property
    def binary(self) -> str:
        return resolve_bin(self.name, self._binary)

    def env(self) -> dict[str, str]:
        return dict(os.environ)

    def cwd(self) -> Path:
        """A neutral working directory, so no project CLAUDE.md or AGENTS.md is picked up."""
        folder = self.workdir or Path.home() / ".cache" / "jobbot" / "cli"
        folder.mkdir(parents=True, exist_ok=True)
        return folder

    async def run(self, command: list[str], stdin: str) -> Completed:
        """Run with retries. A usage limit is raised at once; other failures are retried."""
        last: ProviderError | None = None
        for attempt in range(self.retries + 1):
            try:
                done = await self.runner(command, stdin, self.env(), self.cwd(), self.timeout)
            except ProviderError as error:
                last = error
            else:
                if done.returncode == 0:
                    return done
                combined = done.stdout + done.stderr
                if is_usage_limit(combined):
                    raise UsageLimitError(combined.strip()[:500])
                detail = done.stderr.strip()[:300] or done.stdout.strip()[:300]
                last = ProviderError(f"{self.name} exited {done.returncode}: {detail}")
            if attempt < self.retries:
                await asyncio.sleep(self.retry_wait * (attempt + 1))
        assert last is not None
        raise last
