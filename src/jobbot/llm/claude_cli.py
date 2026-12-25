"""Provider over the claude CLI (subscription login, never an API key).

Every call runs `claude -p --output-format stream-json` (its lines also say what is used of the
subscription) with no settings sources and no built-in tools, so your
hooks, plugins and CLAUDE.md are not loaded and the model cannot touch files: a call costs only its prompt.
"""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from jobbot.llm.cli_base import CLIProvider, Completed
from jobbot.llm.provider import AgentResult, ProviderError
from jobbot.llm.schema import json_schema
from jobbot.llm.usage import LimitWindow, Report, Usage, count, moment, number, section, unreported

T = TypeVar("T", bound=BaseModel)
R = TypeVar("R")

WINDOWS = {"five_hour": 300, "seven_day": 10080}  # minutes, by the name Claude Code gives them

DEFAULT_SYSTEM = "You are a precise assistant. Follow the instructions exactly."


def _with_pdf(prompt: str, pdf: bytes) -> str:
    """One user message for --input-format stream-json: the PDF, then the prompt."""
    source = {"type": "base64", "media_type": "application/pdf", "data": base64.b64encode(pdf).decode()}
    content = [{"type": "document", "source": source}, {"type": "text", "text": prompt}]
    return json.dumps({"type": "user", "message": {"role": "user", "content": content}}) + "\n"


def _result(done: Completed) -> dict[str, Any]:
    """The last result line of the stream, or nothing."""
    return next((event for event in reversed(done.events()) if event.get("type") == "result"), {})


def _failed(result: dict[str, Any]) -> bool:
    return bool(result.get("is_error")) or result.get("subtype") not in (None, "success")


def _limits(done: Completed) -> dict[str, Any]:
    """What the latest answer of the API said about the subscription. Not a documented format."""
    events = [event for event in done.events() if event.get("type") == "rate_limit_event"]
    return section(events[-1], "rate_limit_info") if events else {}


class ClaudeCLI(CLIProvider):
    name = "claude"

    def env(self) -> dict[str, str]:
        env = super().env()
        for key in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
            env.pop(key, None)  # force the subscription login
        return env

    def _base(self, system: str, model: str | None) -> list[str]:
        command = [
            self.binary,
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--setting-sources",
            "",
            "--no-session-persistence",
            "--system-prompt",
            system or DEFAULT_SYSTEM,
        ]
        if model:
            command += ["--model", model]
        return command

    def said(self, done: Completed) -> str:
        result = _result(done)
        if not _failed(result):
            return ""
        return str(result.get("result") or result.get("subtype") or "unknown error").strip()

    def spent(self, done: Completed) -> tuple[Usage, list[LimitWindow]]:
        result, info = _result(done), _limits(done)
        tokens = section(result, "usage")
        fresh, written = count(tokens.get("input_tokens")), count(tokens.get("cache_creation_input_tokens"))
        usage = Usage(
            input_tokens=None if fresh is None else fresh + (written or 0),
            cached_tokens=count(tokens.get("cache_read_input_tokens")),
            output_tokens=count(tokens.get("output_tokens")),
            turns=count(result.get("num_turns")),
        )
        windows = []
        for name, minutes in WINDOWS.items():
            window = section(info, "unifiedWindows", name)
            used = number(window.get("utilization"))
            if used is not None:
                windows.append(LimitWindow(minutes, round(used * 100, 1), moment(window.get("resetsAt"))))
        return usage, windows

    def limit_reached(self, done: Completed) -> tuple[bool, datetime | None]:
        info = _limits(done)
        return info.get("status") == "rejected", moment(info.get("resetsAt"))

    async def limits(self) -> list[LimitWindow]:
        return []  # said with each call only

    async def _call(
        self, command: list[str], prompt: str, read: Callable[[dict[str, Any]], R], report: Report
    ) -> R:
        def answer(done: Completed) -> R:
            result = _result(done)
            if not result:
                raise ProviderError(
                    f"claude returned no result: {done.plain()[:300]!r}", short="Unreadable output"
                )
            if _failed(result):
                raise self.failure(done)
            return read(result)

        return await self.run(command, prompt, answer, report)

    async def complete_text(
        self, prompt: str, *, system: str = "", model: str | None = None, report: Report = unreported
    ) -> str:
        command = [*self._base(system, model), "--tools", ""]
        return await self._call(command, prompt, lambda data: str(data.get("result", "")).strip(), report)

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
        command = self._base(system, model)
        if pdf is not None:  # a document only goes in through the streaming input
            command += ["--input-format", "stream-json"]
            prompt = _with_pdf(prompt, pdf)
        command += ["--tools", "", "--json-schema", json.dumps(json_schema(schema))]

        def read(data: dict[str, Any]) -> T:
            payload = data.get("structured_output")
            try:
                if payload is not None:
                    return schema.model_validate(payload)
                return schema.model_validate_json(str(data.get("result", "")))
            except ValidationError as error:
                raise ProviderError(
                    f"claude output does not match {schema.__name__}: {error}", short="Wrong format"
                ) from error

        return await self._call(command, prompt, read, report)

    async def run_agent(
        self,
        task: str,
        *,
        system: str,
        mcp_config: Path,
        allowed_tools: list[str],
        model: str | None = None,
        report: Report = unreported,
    ) -> AgentResult:
        command = [
            *self._base(system, model),
            "--tools",
            "",
            "--strict-mcp-config",
            "--mcp-config",
            str(mcp_config),
            "--allowedTools",
            ",".join(allowed_tools),
        ]

        def read(data: dict[str, Any]) -> AgentResult:
            return AgentResult(
                output=str(data.get("result", "")).strip(),
                turns=count(data.get("num_turns")) or 0,
                finished=data.get("subtype") == "success",
            )

        return await self._call(command, task, read, report)
