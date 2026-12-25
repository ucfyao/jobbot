from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

from jobbot.llm.cli_base import Completed
from jobbot.llm.provider import ProviderError
from jobbot.llm.usage import Attempt, Report


@dataclass
class Invocation:
    command: list[str]
    stdin: str
    env: dict[str, str]
    cwd: Path


@dataclass
class ScriptedRunner:
    """Stands in for run_process: returns scripted results, records each command.

    A result may be a Completed, a ProviderError (as a timeout would raise), or a callable taking the
    command and returning a Completed (to write codex's --output-last-message file).
    """

    results: list[object]
    calls: list[Invocation] = field(default_factory=list)

    async def __call__(
        self, command: list[str], stdin: str, env: dict[str, str], cwd: Path, timeout: float
    ) -> Completed:
        self.calls.append(Invocation(command, stdin, env, cwd))
        result = self.results.pop(0)
        if isinstance(result, ProviderError):
            raise result
        if callable(result):
            result = result(command)
        assert isinstance(result, Completed)
        return result


def ok(stdout: str = "", stderr: str = "") -> Completed:
    return Completed(0, stdout, stderr)


def fail(code: int = 1, stdout: str = "", stderr: str = "boom") -> Completed:
    return Completed(code, stdout, stderr)


def flag(command: list[str], name: str) -> str:
    return command[command.index(name) + 1]


def reporter(seen: list[Attempt]) -> Report:
    """Keeps each try in `seen`; a failed one may be tried again."""

    def report(attempt: Attempt) -> bool:
        seen.append(attempt)
        return True

    return report
