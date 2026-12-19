"""A signed-in browser for one platform (v1 linkedin_apply.open_browser / linkedin_login).

patchright (a stealth fork of Playwright) with v1's launch arguments; LinkedIn bounces plain Playwright
at sign-in. Each platform keeps its session as a storage-state file under data/profiles/<platform>.json,
written by `jobbot login <platform>` and reused by the appliers. The window is visible, as in v1: the
person watches the form being filled and takes over when asked.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

STEALTH_ARGS = [
    "--disable-blink-features=AutomationControlled",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-popup-blocking",
    "--disable-translate",
    "--disable-autofill",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-logging",
]
VIEWPORT = {"width": 1920, "height": 1080}


def state_file(profiles: Path, platform: str) -> Path:
    return profiles / f"{platform}.json"


@asynccontextmanager
async def open_session(state: Path | None, *, headless: bool = False) -> AsyncIterator[Any]:
    """Yield a page in a fresh context loaded with `state` (when the file exists)."""
    from patchright.async_api import async_playwright

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(headless=headless, args=STEALTH_ARGS)
        try:
            context = await browser.new_context(
                storage_state=str(state) if state and state.exists() else None,
                viewport=VIEWPORT,  # type: ignore[arg-type]
                screen=VIEWPORT,  # type: ignore[arg-type]
                locale="en-US",
                extra_http_headers={"Accept-Language": "en-US,en;q=0.9"},
            )
            yield await context.new_page()
        finally:
            await browser.close()
