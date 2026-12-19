"""Sending an Easy Apply form and seeing that it went (v1 linkedin_apply.py), plus a screenshot helper.

The model never sends: code presses the send control only after the person (or the auto-submit rule)
approved the filled form.
"""

from __future__ import annotations

import asyncio
import contextlib
from pathlib import Path
from typing import Any

from jobbot.apply.linkedin_page import MODAL_SELECTOR


async def screenshot(page: Any, path: Path) -> Path | None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with contextlib.suppress(Exception):
        await page.screenshot(path=str(path), full_page=True)
        return path
    return None


async def detect_submission_success(page: Any) -> bool:
    """Detect LinkedIn's submission confirmation."""
    try:
        return bool(
            await page.evaluate(
                """() => {
                  const text = (document.body.innerText || '').toLowerCase();
                  const confirmation = [
                    'application sent',
                    'application submitted',
                    'your application was sent',
                    'your application has been submitted',
                  ];
                  return confirmation.some(message => text.includes(message));
                }"""
            )
        )
    except Exception:
        return False


async def submit_application(page: Any) -> bool:
    """Click the enabled Easy Apply submit button and verify confirmation."""
    clicked = await page.evaluate(
        """(modalSelector) => {
          const modal = document.querySelector(modalSelector);
          if (!modal) return false;
          const submitWords = ["submit", "submit application", "send application"];
          for (const button of modal.querySelectorAll('button')) {
            const text = (button.innerText || '').trim().toLowerCase();
            const aria = (button.getAttribute('aria-label') || '').trim().toLowerCase();
            const type = (button.getAttribute('type') || '').toLowerCase();
            if (!button.disabled && (type === 'submit' ||
                submitWords.some(word => text.includes(word) || aria.includes(word)))) {
              button.click();
              return true;
            }
          }
          return false;
        }""",
        MODAL_SELECTOR,
    )
    if not clicked:
        return False
    for _ in range(10):
        await asyncio.sleep(1)
        if await detect_submission_success(page):
            return True
    return False
