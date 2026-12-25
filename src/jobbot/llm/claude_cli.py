"""Provider over the claude CLI (subscription login, never an API key).

Every call runs `claude -p --output-format json` with no settings sources and no built-in tools, so your
hooks, plugins and CLAUDE.md are not loaded and the model cannot touch files: a call costs only its prompt.
"""

from __future__ import annotations

import base64
import json
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from jobbot.llm.cli_base import CLIProvider, is_usage_limit
from jobbot.llm.provider import AgentResult, ProviderError, UsageLimitError
from jobbot.llm.schema import json_schema

T = TypeVar("T", bound=BaseModel)

DEFAULT_SYSTEM = "You are a precise assistant. Follow the instructions exactly."


def _with_pdf(prompt: str, pdf: bytes) -> str:
    """One user message for --input-format stream-json: the PDF, then the prompt."""
    source = {"type": "base64", "media_type": "application/pdf", "data": base64.b64encode(pdf).decode()}
    content = [{"type": "document", "source": source}, {"type": "text", "text": prompt}]
    return json.dumps({"type": "user", "message": {"role": "user", "content": content}}) + "\n"


def _answer(stdout: str) -> dict[str, Any]:
    """The result: the whole output, or the last result line of a stream."""
    for text in (stdout, *reversed(stdout.splitlines())):
        try:
            data = json.loads(text)
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict) and (text is stdout or data.get("type") == "result"):
            return data
    raise ProviderError(f"claude returned non-JSON output: {stdout[:300]!r}")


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
            "json",
            "--setting-sources",
            "",
            "--no-session-persistence",
            "--system-prompt",
            system or DEFAULT_SYSTEM,
        ]
        if model:
            command += ["--model", model]
        return command

    async def _call(self, command: list[str], prompt: str) -> dict[str, Any]:
        done = await self.run(command, prompt)
        data = _answer(done.stdout)
        if data.get("is_error") or data.get("subtype") not in (None, "success"):
            message = str(data.get("result") or data.get("subtype") or "unknown error")
            if is_usage_limit(message):
                raise UsageLimitError(message[:500])
            raise ProviderError(f"claude reported an error: {message[:300]}")
        return data

    async def complete_text(self, prompt: str, *, system: str = "", model: str | None = None) -> str:
        data = await self._call([*self._base(system, model), "--tools", ""], prompt)
        return str(data.get("result", "")).strip()

    async def complete(
        self,
        prompt: str,
        schema: type[T],
        *,
        system: str = "",
        model: str | None = None,
        pdf: bytes | None = None,
    ) -> T:
        command = self._base(system, model)
        if (
            pdf is not None
        ):  # a document only goes in through the streaming input, which needs streaming output
            command[command.index("--output-format") + 1] = "stream-json"
            command += ["--input-format", "stream-json", "--verbose"]
            prompt = _with_pdf(prompt, pdf)
        command += ["--tools", "", "--json-schema", json.dumps(json_schema(schema))]
        data = await self._call(command, prompt)
        payload = data.get("structured_output")
        try:
            if payload is not None:
                return schema.model_validate(payload)
            return schema.model_validate_json(str(data.get("result", "")))
        except ValidationError as error:
            raise ProviderError(f"claude output does not match {schema.__name__}: {error}") from error

    async def run_agent(
        self,
        task: str,
        *,
        system: str,
        mcp_config: Path,
        allowed_tools: list[str],
        model: str | None = None,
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
        data = await self._call(command, task)
        return AgentResult(
            output=str(data.get("result", "")).strip(),
            turns=int(data.get("num_turns") or 0),
            finished=data.get("subtype") == "success",
        )
