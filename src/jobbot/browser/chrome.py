"""A browser the agent can drive: one persistent profile, reachable over CDP (ApplyPilot apply/chrome.py).

The form agent runs in the claude/codex CLI, which starts our jobbot-browser MCP server as its own process;
that server reaches this browser through the Chrome DevTools port. jobbot keeps its own handle on the
same page, so the send is done by our code after approval, never by the model. The profile folder keeps
the sign-ins and the candidate accounts the agent makes on ATS sites (each Workday company is one).
The window is visible: what is done in the person's name happens in front of them.
"""

from __future__ import annotations

import socket
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from jobbot.browser.session import STEALTH_ARGS


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return int(probe.getsockname()[1])


@asynccontextmanager
async def open_agent_browser(profile_dir: Path, *, headless: bool = False) -> AsyncIterator[tuple[str, Any]]:
    """Yield the CDP address and the first page of a persistent browser profile."""
    from patchright.async_api import async_playwright

    profile_dir.mkdir(parents=True, exist_ok=True)
    port = free_port()
    async with async_playwright() as playwright:
        context = await playwright.chromium.launch_persistent_context(
            str(profile_dir),
            headless=headless,
            args=[*STEALTH_ARGS, f"--remote-debugging-port={port}", "--deny-permission-prompts"],
            viewport={"width": 1280, "height": 900},
        )
        try:
            page = context.pages[0] if context.pages else await context.new_page()
            yield f"http://127.0.0.1:{port}", page
        finally:
            await context.close()
