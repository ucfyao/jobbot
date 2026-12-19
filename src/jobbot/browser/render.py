"""Render a page in a headless browser and return its HTML after scripts ran.

Most career pages and some ATS pages draw their postings with JavaScript, so a plain request sees an
empty shell. One browser per call keeps it simple; enrich and smartextract call it rarely.
"""

from __future__ import annotations

import contextlib
from collections.abc import Awaitable, Callable

from jobbot.sources.base import SourceError

Render = Callable[[str], Awaitable[str]]


async def render_page(url: str) -> str:
    from patchright.async_api import async_playwright

    async with async_playwright() as driver:
        browser = await driver.chromium.launch(headless=True)
        try:
            page = await browser.new_page()
            await page.goto(url, wait_until="domcontentloaded", timeout=45_000)
            # pages that keep polling never go idle; what has loaded by then is enough
            with contextlib.suppress(Exception):
                await page.wait_for_load_state("networkidle", timeout=10_000)
            return await page.content()
        except Exception as error:  # playwright raises its own error types for timeouts and crashes
            raise SourceError(f"could not load {url}: {error}") from error
        finally:
            await browser.close()
