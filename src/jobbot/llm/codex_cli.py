"""Provider over the codex CLI (ChatGPT subscription login).

`codex exec` has no system prompt flag, so the system text is wrapped into the prompt.
It runs ephemeral, in a read-only sandbox, outside any git repo. For agent runs the MCP servers come from
`-c mcp_servers.<name>.*` overrides; codex cannot restrict its own tools to an allow-list, so the
jobbot-browser guard is the boundary that matters.

What is used of the subscription is asked of `codex app-server`, which calls no model.
"""

from __future__ import annotations

import asyncio
import json
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any, TypeVar

from pydantic import BaseModel, ValidationError

from jobbot.llm.cli_base import CLIProvider, Completed, kill, own_group
from jobbot.llm.provider import AgentResult, PdfUnsupported, ProviderError
from jobbot.llm.schema import strict_json_schema
from jobbot.llm.usage import LimitWindow, Report, Usage, count, moment, number, section, unreported

T = TypeVar("T", bound=BaseModel)
R = TypeVar("R")

LIMITS_TIMEOUT_S = 20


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
            "--json",
            "--output-last-message",
            str(out),
        ]
        if model:
            command += ["--model", model]
        return command

    def said(self, done: Completed) -> str:
        events = done.events()
        failed = [section(e, "error").get("message") for e in events if e.get("type") == "turn.failed"]
        errors = [e.get("message") for e in events if e.get("type") == "error"]
        return next((str(text).strip() for text in [*reversed(failed), *reversed(errors)] if text), "")

    def spent(self, done: Completed) -> tuple[Usage, list[LimitWindow]]:
        ended = [e for e in done.events() if e.get("type") == "turn.completed"]
        tokens = section(ended[-1], "usage") if ended else {}
        whole, cached = count(tokens.get("input_tokens")), count(tokens.get("cached_input_tokens"))
        fresh = None if whole is None else max(whole - (cached or 0), 0)  # codex counts them together
        return Usage(fresh, cached, count(tokens.get("output_tokens"))), []

    async def _exec(
        self, extra: list[str], prompt: str, model: str | None, read: Callable[[str], R], report: Report
    ) -> R:
        with tempfile.TemporaryDirectory(prefix="jobbot-codex-") as tmp:
            out = Path(tmp) / "last.txt"

            def answer(done: Completed) -> R:
                text = out.read_text(encoding="utf-8").strip() if out.exists() else ""
                if not text:
                    if self.said(done):
                        raise self.failure(done)
                    raise ProviderError("codex returned an empty answer", short="Empty answer")
                return read(text)

            return await self.run([*self._base(out, model), *extra, "-"], prompt, answer, report)

    async def limits(self) -> list[LimitWindow]:
        """Ask `codex app-server`, which speaks JSON-RPC, a line each way."""
        process = await asyncio.create_subprocess_exec(
            self.binary, "app-server",
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            env=self.env(), cwd=self.cwd(), limit=1 << 20, **own_group(),
        )  # fmt: skip
        assert process.stdin is not None and process.stdout is not None
        stdin, stdout = process.stdin, process.stdout

        async def ask(n: int, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
            stdin.write((json.dumps({"id": n, "method": method, "params": params}) + "\n").encode())
            await stdin.drain()
            while line := await stdout.readline():
                try:
                    said = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if isinstance(said, dict) and said.get("id") == n and "method" not in said:
                    if "error" in said:
                        raise ProviderError(str(section(said, "error").get("message") or "refused")[:300])
                    return section(said, "result")
            raise ProviderError("codex app-server ended without an answer")

        try:
            async with asyncio.timeout(LIMITS_TIMEOUT_S):
                await ask(1, "initialize", {"clientInfo": {"name": "jobbot", "version": "1"}})
                stdin.write(b'{"method": "initialized"}\n')
                found = section(await ask(2, "account/rateLimits/read"), "rateLimits")
        except TimeoutError as error:
            raise ProviderError("codex app-server did not answer", short="Timed out") from error
        except (OSError, ValueError) as error:  # it ended early, or sent a line beyond all measure
            raise ProviderError(f"codex app-server failed: {error}") from error
        finally:
            if process.returncode is None:
                await kill(process)
        windows = []
        for name in ("primary", "secondary"):  # which is which depends on the plan: the length says
            window = section(found, name)
            minutes, used = count(window.get("windowDurationMins")), number(window.get("usedPercent"))
            if minutes and used is not None:
                windows.append(LimitWindow(minutes, used, moment(window.get("resetsAt"))))
        return windows

    async def complete_text(
        self, prompt: str, *, system: str = "", model: str | None = None, report: Report = unreported
    ) -> str:
        return await self._exec([], wrap(system, prompt), model, str, report)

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
        if pdf is not None:
            raise PdfUnsupported("codex cannot read a PDF: paste the text of your CV instead")

        def read(text: str) -> T:
            try:
                return schema.model_validate_json(text)
            except ValidationError as error:
                raise ProviderError(
                    f"codex output does not match {schema.__name__}: {error}", short="Wrong format"
                ) from error

        with tempfile.TemporaryDirectory(prefix="jobbot-schema-") as tmp:
            schema_file = Path(tmp) / "schema.json"
            schema_file.write_text(json.dumps(strict_json_schema(schema)))
            extra = ["--output-schema", str(schema_file)]
            return await self._exec(extra, wrap(system, prompt), model, read, report)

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
        _ = allowed_tools  # codex has no allow-list; the MCP guard enforces what the agent may do
        extra = mcp_overrides(mcp_config)
        return await self._exec(
            extra, wrap(system, task), model, lambda text: AgentResult(output=text), report
        )
