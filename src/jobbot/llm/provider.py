"""The Provider protocol: every model call goes through a subscription CLI (claude or codex).

Two kinds of call:
- `complete` / `complete_text`: one prompt in, one answer out (scoring, drafting, answering a question).
- `run_agent`: a multi-turn task that may only use the tools of the given MCP server (form filling).
  The step limit is enforced by that MCP server (mcp/guard.py), not by the CLI.

Each run of the CLI, retries included, is told to `report` (llm/usage.py).
"""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Protocol, TypeVar, runtime_checkable

from pydantic import BaseModel

from jobbot.llm.usage import LimitWindow, Report, unreported

T = TypeVar("T", bound=BaseModel)


class ProviderError(RuntimeError):
    """The CLI failed or returned something unusable. `short` says so in a few words, for the list of calls:
    it never quotes an answer."""

    def __init__(self, message: str = "", *, short: str = "Failed") -> None:
        super().__init__(message)
        self.short = short


class PdfUnsupported(ProviderError):
    """This CLI cannot take a PDF."""


class UsageLimitError(ProviderError):
    """The subscription's usage limit was reached: stop the stage until `resets_at`, when that is known."""

    def __init__(self, message: str = "", *, resets_at: datetime | None = None) -> None:
        super().__init__(message, short="Limit reached")
        self.resets_at = resets_at


class AgentResult(BaseModel):
    output: str
    turns: int = 0
    finished: bool = True


@runtime_checkable
class Provider(Protocol):
    name: str

    async def complete_text(
        self, prompt: str, *, system: str = "", model: str | None = None, report: Report = unreported
    ) -> str: ...

    async def complete(
        self,
        prompt: str,
        schema: type[T],
        *,
        system: str = "",
        model: str | None = None,
        pdf: bytes | None = None,
        report: Report = unreported,
    ) -> T:
        """Answer as JSON matching `schema`; raise ProviderError if it does not parse. `pdf` goes with the
        prompt; a CLI that takes none raises PdfUnsupported."""
        ...

    async def run_agent(
        self,
        task: str,
        *,
        system: str,
        mcp_config: Path,
        allowed_tools: list[str],
        model: str | None = None,
        report: Report = unreported,
    ) -> AgentResult: ...

    async def limits(self) -> list[LimitWindow]:
        """What is used of the subscription, asked without calling a model. Empty when the CLI only says so
        with its calls."""
        ...
