"""The tool-level browser interface used by the jobbot-browser MCP server.

The MCP server exposes these tools to the agent; guard and watchdog wrap a ToolBrowser, so they can be
tested against FakeBrowser without a real Chrome.
"""

from __future__ import annotations

from typing import Any, Protocol, runtime_checkable

from pydantic import BaseModel, Field


class ToolResult(BaseModel):
    text: str = ""
    images: list[bytes] = Field(default_factory=list)
    error: bool = False


@runtime_checkable
class ToolBrowser(Protocol):
    async def call(self, tool: str, arguments: dict[str, Any]) -> ToolResult: ...

    async def url(self) -> str: ...
