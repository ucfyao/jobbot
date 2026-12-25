"""Provider over the codex CLI (ChatGPT subscription login).

`codex exec` has no system prompt flag, so the system text is wrapped into the prompt.
It runs ephemeral, in a read-only sandbox, outside any git repo. For agent runs the MCP servers come from
`-c mcp_servers.<name>.*` overrides; codex cannot restrict its own tools to an allow-list, so the
jobbot-browser guard is the boundary that matters.
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from jobbot.llm.cli_base import CLIProvider
from jobbot.llm.provider import AgentResult, PdfUnsupported, ProviderError
from jobbot.llm.schema import strict_json_schema

T = TypeVar("T", bound=BaseModel)


def wrap(system: str, prompt: str) -> str:
    if not system:
        return prompt
    return (
        f"<SYSTEM INSTRUCTIONS>\n{system}\n</SYSTEM INSTRUCTIONS>\n\n"
        f"<USER REQUEST>\n{prompt}\n</USER REQUEST>"
    )


def _toml(value: Any) -> str:
    """A TOML value for a `-c key=value` override (JSON strings and arrays are valid TOML)."""
    if isinstance(value, dict):
        return "{" + ", ".join(f"{k} = {_toml(v)}" for k, v in value.items()) + "}"
    return json.dumps(value)


def mcp_overrides(mcp_config: Path) -> list[str]:
    """Turn a claude-style MCP config ({"mcpServers": {name: {command, args, env}}}) into codex -c flags."""
    servers: dict[str, dict[str, Any]] = json.loads(mcp_config.read_text())["mcpServers"]
    flags: list[str] = []
    for name, spec in servers.items():
        for key in ("command", "args", "env"):
            if key in spec:
                flags += ["-c", f"mcp_servers.{name}.{key}={_toml(spec[key])}"]
    return flags


class CodexCLI(CLIProvider):
    name = "codex"

    def _base(self, out: Path, model: str | None) -> list[str]:
        command = [
            self.binary,
            "exec",
            "--ephemeral",
            "--sandbox",
            "read-only",
            "--skip-git-repo-check",
            "--color",
            "never",
            "--output-last-message",
            str(out),
        ]
        if model:
            command += ["--model", model]
        return command

    async def _exec(self, extra: list[str], prompt: str, model: str | None) -> str:
        with tempfile.TemporaryDirectory(prefix="jobbot-codex-") as tmp:
            out = Path(tmp) / "last.txt"
            done = await self.run([*self._base(out, model), *extra, "-"], prompt)
            text = out.read_text(encoding="utf-8").strip() if out.exists() else done.stdout.strip()
        if not text:
            raise ProviderError("codex returned an empty answer")
        return text

    async def complete_text(self, prompt: str, *, system: str = "", model: str | None = None) -> str:
        return await self._exec([], wrap(system, prompt), model)

    async def complete(
        self,
        prompt: str,
        schema: type[T],
        *,
        system: str = "",
        model: str | None = None,
        pdf: bytes | None = None,
    ) -> T:
        if pdf is not None:
            raise PdfUnsupported("codex cannot read a PDF: paste the text of your CV instead")
        with tempfile.TemporaryDirectory(prefix="jobbot-schema-") as tmp:
            schema_file = Path(tmp) / "schema.json"
            schema_file.write_text(json.dumps(strict_json_schema(schema)))
            text = await self._exec(["--output-schema", str(schema_file)], wrap(system, prompt), model)
        try:
            return schema.model_validate_json(text)
        except ValidationError as error:
            raise ProviderError(f"codex output does not match {schema.__name__}: {error}") from error

    async def run_agent(
        self,
        task: str,
        *,
        system: str,
        mcp_config: Path,
        allowed_tools: list[str],
        model: str | None = None,
    ) -> AgentResult:
        _ = allowed_tools  # codex has no allow-list; the MCP guard enforces what the agent may do
        output = await self._exec(mcp_overrides(mcp_config), wrap(system, task), model)
        return AgentResult(output=output)
