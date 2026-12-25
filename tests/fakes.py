"""Scripted stand-ins for the model and the browser, so every layer is tested offline."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel

from jobbot.browser.base import ToolResult
from jobbot.llm.provider import AgentResult, ProviderError, UsageLimitError

T = TypeVar("T", bound=BaseModel)


@dataclass
class Call:
    kind: str
    prompt: str
    system: str = ""
    model: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


class FakeProvider:
    """Replies from a queue. Each reply is a str, a dict (for `complete`), an AgentResult or an Exception."""

    name = "fake"

    def __init__(self, replies: list[Any] | None = None) -> None:
        self.replies: deque[Any] = deque(replies or [])
        self.calls: list[Call] = []

    def _next(self) -> Any:
        if not self.replies:
            raise AssertionError("FakeProvider ran out of scripted replies")
        reply = self.replies.popleft()
        if isinstance(reply, Exception):
            raise reply
        return reply

    async def complete_text(self, prompt: str, *, system: str = "", model: str | None = None) -> str:
        self.calls.append(Call("text", prompt, system, model))
        return str(self._next())

    async def complete(
        self,
        prompt: str,
        schema: type[T],
        *,
        system: str = "",
        model: str | None = None,
        pdf: bytes | None = None,
    ) -> T:
        self.calls.append(Call("json", prompt, system, model, {"schema": schema.__name__, "pdf": pdf}))
        reply = self._next()
        try:
            return (
                schema.model_validate(reply) if isinstance(reply, dict) else schema.model_validate_json(reply)
            )
        except ValueError as error:
            raise ProviderError(f"reply does not match {schema.__name__}: {error}") from error

    async def run_agent(
        self,
        task: str,
        *,
        system: str,
        mcp_config: Path,
        allowed_tools: list[str],
        model: str | None = None,
    ) -> AgentResult:
        self.calls.append(
            Call(
                "agent",
                task,
                system,
                model,
                {"mcp_config": mcp_config, "allowed_tools": allowed_tools},
            )
        )
        reply = self._next()
        return reply if isinstance(reply, AgentResult) else AgentResult(output=str(reply))


def usage_limit() -> UsageLimitError:
    return UsageLimitError("usage limit reached")


class FakeBrowser:
    """Answers tool calls from a script keyed by tool name; records every call."""

    def __init__(
        self, script: dict[str, list[ToolResult]] | None = None, start_url: str = "about:blank"
    ) -> None:
        self.script: dict[str, deque[ToolResult]] = {k: deque(v) for k, v in (script or {}).items()}
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.current_url = start_url

    async def call(self, tool: str, arguments: dict[str, Any]) -> ToolResult:
        self.calls.append((tool, arguments))
        if tool == "navigate" and "url" in arguments:
            self.current_url = str(arguments["url"])
        queue = self.script.get(tool)
        if queue:
            return queue.popleft()
        return ToolResult(text="ok")

    async def url(self) -> str:
        return self.current_url
