"""What the claude and codex providers share: finding the binary, running it, spotting usage limits.

Includes the absolute-path fallbacks that launchd needs
(its PATH is only /usr/bin:/bin, so `shutil.which` finds nothing there), and where the installers put
them on Windows.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
import shutil
import signal
import sys
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, TypeVar

from jobbot.llm.provider import ProviderError, UsageLimitError
from jobbot.llm.usage import Attempt, LimitWindow, Report, Usage, moment, unreported

T = TypeVar("T")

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


def installed(name: str, override: str | None = None) -> bool:
    """Whether the CLI is there; not whether it is signed in."""
    try:
        return bool(resolve_bin(name, override))
    except ProviderError:
        return False


@dataclass(frozen=True)
class Completed:
    returncode: int
    stdout: str
    stderr: str

    def events(self) -> list[dict[str, Any]]:
        """The JSON objects among the lines of the output, in order."""
        found = []
        for line in self.stdout.split("\n"):  # splitlines() would also cut at a U+2028 inside a string
            if line.startswith("{"):
                with contextlib.suppress(json.JSONDecodeError):
                    found.append(json.loads(line))
        return found

    def plain(self) -> str:
        """What it said besides those: an error of the program itself, never an answer in a stream."""
        lines = [line for line in self.stdout.split("\n") if not line.startswith("{")]
        return "\n".join([self.stderr.strip(), *lines]).strip()


Runner = Callable[[list[str], str, dict[str, str], Path, float], Awaitable[Completed]]


WINDOWS = sys.platform == "win32"


def own_group() -> dict[str, Any]:
    """Options that start a CLI in a group of its own, so that ending it also ends what it started."""
    return {} if WINDOWS else {"process_group": 0}


async def kill(process: asyncio.subprocess.Process) -> None:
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
        **own_group(),
    )
    try:
        out, err = await asyncio.wait_for(process.communicate(stdin.encode()), timeout=timeout)
    except TimeoutError as error:
        await kill(process)
        raise ProviderError(
            f"{Path(command[0]).name} timed out after {timeout:.0f}s", short="Timed out"
        ) from error
    except asyncio.CancelledError:  # the run was stopped: do not leave the model working
        await kill(process)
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

    def said(self, done: Completed) -> str:
        """The error in the output of a call that failed, or nothing. Subclasses know where it is."""
        raise NotImplementedError

    def spent(self, done: Completed) -> tuple[Usage, list[LimitWindow]]:
        """What the call cost and what is used of the subscription, as far as the output says."""
        raise NotImplementedError

    def limit_reached(self, done: Completed) -> tuple[bool, datetime | None]:
        """Whether the output says outright that the subscription refused the call, and until when."""
        return False, None

    def failure(self, done: Completed) -> ProviderError:
        """Why the call failed. Only an error is looked at for a usage limit: the rest of a stream holds
        postings and answers, which may well speak of rate limits."""
        said = self.said(done)
        text = said or done.plain()
        refused, resets_at = self.limit_reached(done)
        if refused or is_usage_limit(text):
            stamp = re.search(r"\|(\d{10})\b", text)
            resets_at = resets_at or (moment(int(stamp[1])) if stamp else None)
            return UsageLimitError(text[:500] or f"{self.name} usage limit reached", resets_at=resets_at)
        how = f"exited {done.returncode}" if done.returncode else "reported an error"
        short = said.splitlines()[0][:120] if said else how.capitalize()
        return ProviderError(f"{self.name} {how}: {text[:300]}", short=short)

    async def run(
        self, command: list[str], stdin: str, read: Callable[[Completed], T], report: Report = unreported
    ) -> T:
        """Run the CLI and `read` its answer, telling `report` of every try. A usage limit and an answer that
        cannot be read are raised at once; other failures are retried."""
        for attempt in range(self.retries + 1):
            began = time.monotonic()
            done: Completed | None = None
            again = True
            try:
                done = await self.runner(command, stdin, self.env(), self.cwd(), self.timeout)
                if done.returncode != 0:
                    raise self.failure(done)
                again = False
                answer = read(done)
            except asyncio.CancelledError:  # it was asked all the same
                report(Attempt("error", time.monotonic() - began, "Stopped"))
                raise
            except ProviderError as error:
                limit = isinstance(error, UsageLimitError)
                usage, windows = self.spent(done) if done else (Usage(), [])
                more = report(
                    Attempt(
                        "limit" if limit else "error",
                        time.monotonic() - began,
                        error.short,
                        usage,
                        windows,
                        error.resets_at if isinstance(error, UsageLimitError) else None,
                    )
                )
                if limit or not again or not more or attempt == self.retries:
                    raise
            else:
                usage, windows = self.spent(done)
                report(Attempt("ok", time.monotonic() - began, "", usage, windows))
                return answer
            await asyncio.sleep(self.retry_wait * (attempt + 1))
        raise AssertionError("the last try returns or raises")
