"""The one entry point every stage uses for model calls.

`LLM` picks the provider and model for a call (`models` in settings.yaml), serves cached answers, checks that
it may be made (llm/quota.py), and records each real one, whether it worked or not.
"""

from __future__ import annotations

import contextlib
import re
import sqlite3
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import TypeVar, cast

from pydantic import BaseModel

from jobbot.llm.cache import Cache
from jobbot.llm.claude_cli import ClaudeCLI
from jobbot.llm.codex_cli import CodexCLI
from jobbot.llm.provider import AgentResult, Provider, ProviderError, UsageLimitError
from jobbot.llm.quota import QuotaGuard
from jobbot.llm.usage import Attempt, Report, current_application
from jobbot.settings import CallName, ModelSettings, Settings

T = TypeVar("T", bound=BaseModel)
R = TypeVar("R")

# Names only one program knows. A model kept from before the provider was changed is not passed on to the
# other one, which would refuse every call; a name in neither list is passed on as it is.
_CLAUDE_MODEL = re.compile(r"claude|^(sonnet|opus|haiku|fable)\b", re.IGNORECASE)
_CODEX_MODEL = re.compile(r"^(gpt|codex|o\d)", re.IGNORECASE)


def model_for(provider: str, model: str | None) -> str | None:
    """`model` as this provider can take it: None, its own default, for a model of the other one."""
    others = _CLAUDE_MODEL if provider == "codex" else _CODEX_MODEL
    return None if model is None or others.search(model) else model


def build_providers(settings: Settings) -> dict[str, Provider]:
    cfg = settings.providers
    workdir = settings.data.cache / "cli"
    return {
        "claude": ClaudeCLI(cfg.claude_bin, timeout=cfg.timeout_s, workdir=workdir),
        "codex": CodexCLI(cfg.codex_bin, timeout=cfg.timeout_s, workdir=workdir),
    }


class LLM:
    def __init__(
        self,
        settings: Settings,
        conn: sqlite3.Connection,
        providers: dict[str, Provider] | None = None,
        cache: Cache | None = None,
    ) -> None:
        self.settings = settings
        self.providers = providers if providers is not None else build_providers(settings)
        self.quota = QuotaGuard(conn, settings.daily_calls)
        self.cache = cache if cache is not None else Cache(settings.data.cache / "llm")

    def route(self, call: str) -> tuple[Provider, str | None]:
        """The provider and model for `call`: its own, else those of `models.default`. A call with a program
        of its own and no model gets that program's own default (None)."""
        models = self.settings.models
        usual, own = models["default"], models.get(cast(CallName, call), ModelSettings())
        name = own.provider or usual.provider
        assert name is not None  # settings fills it in
        model = model_for(name, own.model)
        if not model and own.provider is None:
            model = model_for(name, usual.model)
        return self.providers[name], model or None

    def check(self, call: str) -> None:
        """Raise QuotaExceeded when `call` cannot be made now."""
        self.quota.check(call, self.route(call)[0].name)

    async def _call(
        self, call: str, provider: Provider, model: str | None, make: Callable[[Report], Awaitable[R]]
    ) -> R:
        self.quota.check(call, provider.name)
        application = current_application()

        def report(attempt: Attempt) -> bool:
            self.quota.record(call, provider.name, attempt, model=model, application_id=application)
            return self.quota.remaining(call) != 0  # a retry is a call like any other

        try:
            return await make(report)
        except UsageLimitError as error:
            if error.resets_at is None:  # it may say when it is back if asked
                with contextlib.suppress(ProviderError):
                    limits = await provider.limits()
                    if any(window.used_percent >= 100 for window in limits):
                        self.quota.learn(provider.name, limits)
            raise

    def _key(self, kind: str, provider: Provider, model: str | None, system: str, prompt: str) -> str:
        return Cache.key(kind, provider.name, model or "", system, prompt)

    async def complete(
        self,
        call: str,
        prompt: str,
        schema: type[T],
        *,
        system: str = "",
        use_cache: bool = True,
        pdf: bytes | None = None,
    ) -> T:
        use_cache = (
            use_cache and pdf is None
        )  # the key does not cover the PDF, and a CV stays out of the cache
        provider, model = self.route(call)
        key = self._key(f"json:{schema.__name__}", provider, model, system, prompt)
        if use_cache and (hit := self.cache.get(call, key)) is not None:
            return schema.model_validate(hit)
        result = await self._call(
            call,
            provider,
            model,
            lambda report: provider.complete(
                prompt, schema, system=system, model=model, pdf=pdf, report=report
            ),
        )
        if use_cache:
            self.cache.put(call, key, result.model_dump(mode="json"))
        return result

    async def complete_text(self, call: str, prompt: str, *, system: str = "", use_cache: bool = True) -> str:
        provider, model = self.route(call)
        key = self._key("text", provider, model, system, prompt)
        if use_cache and (hit := self.cache.get(call, key)) is not None:
            return str(hit)
        text = await self._call(
            call,
            provider,
            model,
            lambda report: provider.complete_text(prompt, system=system, model=model, report=report),
        )
        if use_cache:
            self.cache.put(call, key, text)
        return text

    async def run_agent(
        self, call: str, task: str, *, system: str, mcp_config: Path, allowed_tools: list[str]
    ) -> AgentResult:
        """Never cached: every agent run acts on a live page."""
        provider, model = self.route(call)
        return await self._call(
            call,
            provider,
            model,
            lambda report: provider.run_agent(
                task,
                system=system,
                mcp_config=mcp_config,
                allowed_tools=allowed_tools,
                model=model,
                report=report,
            ),
        )
