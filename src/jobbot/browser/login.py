"""`jobbot login <platform>`: sign in by hand in a visible window and keep the session (v1 linkedin_login.py).

LinkedIn is recognised by its signed-in URLs, as in v1. Other platforms have no such rule yet: the
person presses Enter in the terminal once signed in.
"""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable
from pathlib import Path

from jobbot.browser.session import open_session

START_URLS = {
    "linkedin": "https://www.linkedin.com/feed/",
    "seek": "https://www.seek.com.au/oauth/login",
    "indeed": "https://secure.indeed.com/auth",
    "gmail": "https://mail.google.com/",
}
UNAUTH_PATTERNS = ("/login", "/checkpoint", "/uas/login", "/signup", "/authwall", "/challenge")
AUTH_PATTERNS = ("/feed/", "/jobs/", "/in/", "/mynetwork/", "/notifications/", "/messaging/")
WAIT_S = 600


def looks_signed_in(url: str) -> bool:
    """v1 `_looks_authed` (LinkedIn)."""
    if not url or url == "about:blank" or any(p in url for p in UNAUTH_PATTERNS):
        return False
    return any(p in url for p in AUTH_PATTERNS)


async def login(
    platform: str,
    state: Path,
    *,
    say: Callable[[str], None] = print,
    press_enter: Callable[[], Awaitable[object]] | None = None,
) -> bool:
    """Open the platform, wait for the person to sign in, save the session. True when signed in."""
    state.parent.mkdir(parents=True, exist_ok=True)
    async with open_session(state) as page:
        try:
            await page.goto(START_URLS[platform], timeout=30_000)
        except Exception as error:  # a slow first load still leaves the window usable
            say(f"navigation warning: {error}")
        await asyncio.sleep(2)
        if platform == "linkedin":
            if not looks_signed_in(page.url):
                say("Sign in in the browser window (password, 2FA, email check: all by hand). Waiting...")
                for _ in range(WAIT_S // 2):
                    if looks_signed_in(page.url):
                        break
                    await asyncio.sleep(2)
            signed_in = looks_signed_in(page.url)
        else:
            say("Sign in in the browser window, then press Enter here.")
            await (press_enter() if press_enter else asyncio.to_thread(input))
            signed_in = True
        await page.context.storage_state(path=str(state))
    say(f"session saved to {state}" if signed_in else f"not signed in; saved what there is to {state}")
    return signed_in
