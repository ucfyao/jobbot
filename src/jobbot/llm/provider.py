"""The Provider protocol: every model call goes through a subscription CLI (claude or codex).

Two kinds of call:
- `complete` / `complete_text`: one prompt in, one answer out (scoring, drafting, answering a question).
- `run_agent`: a multi-turn task that may only use the tools of the given MCP server (form filling).
  The step limit is enforced by that MCP server (mcp/guard.py), not by the CLI.
"""

from __future__ import annotations

from pathlib import Path
from typing import Protocol, TypeVar, runtime_checkable

from pydantic import BaseModel

T = TypeVar("T", bound=BaseModel)


class ProviderError(RuntimeError):
    """The CLI failed or returned something unusable."""


class PdfUnsupported(ProviderError):
    """This CLI cannot take a PDF."""


class UsageLimitError(ProviderError):
    """The subscription's usage limit was reached: stop the stage, do not retry today."""


class AgentResult(BaseModel):
    output: str
    turns: int = 0
    finished: bool = True


@runtime_checkable
class Provider(Protocol):
    name: str

    async def complete_text(self, prompt: str, *, system: str = "", model: str | None = None) -> str: ...

    async def complete(
        self,
        prompt: str,
        schema: type[T],
        *,
        system: str = "",
        model: str | None = None,
        pdf: bytes | None = None,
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
    ) -> AgentResult: ...
