"""Real CLI calls. Skipped by default (they use your subscription): run with `pytest -m live`."""

from __future__ import annotations

import pytest
from pydantic import BaseModel

from jobbot.llm.claude_cli import ClaudeCLI

pytestmark = pytest.mark.live


class Fit(BaseModel):
    score: int
    reason: str


async def test_claude_structured_output() -> None:
    answer = await ClaudeCLI(timeout=120).complete(
        "Rate from 0 to 100 how well a 'Python developer' fits 'Senior Python Engineer'. One short reason.",
        Fit,
        model="haiku",
    )
    assert 0 <= answer.score <= 100 and answer.reason
