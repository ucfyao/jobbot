"""Schema conversion, quota guard, cache and prompt files."""

from __future__ import annotations

import sqlite3
from datetime import date
from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.llm import prompts
from jobbot.llm.cache import Cache
from jobbot.llm.quota import QuotaExceeded, QuotaGuard
from jobbot.llm.schema import json_schema, strict_json_schema


class Item(BaseModel):
    text: str
    fact_id: str | None = None


class Draft(BaseModel):
    title: str
    items: list[Item]
    score: int = 0


def test_strict_schema_inlines_refs_and_requires_everything() -> None:
    assert "$defs" in json_schema(Draft)
    strict = strict_json_schema(Draft)
    assert "$defs" not in str(strict) and "$ref" not in str(strict)
    assert strict["required"] == ["title", "items", "score"]
    assert strict["additionalProperties"] is False
    item = strict["properties"]["items"]["items"]
    assert item["additionalProperties"] is False and item["required"] == ["text", "fact_id"]
    assert strict["properties"]["score"]["type"] == ["integer", "null"]


def test_quota_caps_each_stage(conn: sqlite3.Connection) -> None:
    guard = QuotaGuard(conn, {"score": 2}, today=date(2026, 12, 19))
    for _ in range(2):
        guard.check("score")
        guard.record("score", "claude")
    assert guard.remaining("score") == 0
    with pytest.raises(QuotaExceeded, match="daily cap of 2"):
        guard.check("score")
    guard.check("draft")  # no cap configured
    assert guard.remaining("draft") is None


def test_usage_limit_pauses_every_stage_for_the_day(conn: sqlite3.Connection) -> None:
    guard = QuotaGuard(conn, {"score": 50, "draft": 50}, today=date(2026, 12, 19))
    guard.record("draft", "claude", limit_hit=True)
    with pytest.raises(QuotaExceeded, match="usage limit"):
        guard.check("score")
    QuotaGuard(conn, {"score": 50}, today=date(2026, 12, 20)).check("score")


def test_cache_round_trip_and_corruption(tmp_path: Path) -> None:
    cache = Cache(tmp_path)
    key = Cache.key("a", "b")
    assert key != Cache.key("ab", "")
    assert cache.get("score", key) is None
    cache.put("score", key, {"score": 70})
    assert cache.get("score", key) == {"score": 70}
    (tmp_path / "score" / f"{key}.json").write_text("{broken")
    assert cache.get("score", key) is None


def test_prompt_front_matter_and_render() -> None:
    prompt = prompts.parse("score", '---\nversion: 3\n---\nRate $title.\nReply as {"score": 0}.\n')
    assert prompt.id == "score@3"
    assert prompt.render(title="Engineer") == 'Rate Engineer.\nReply as {"score": 0}.\n'
    with pytest.raises(prompts.PromptError, match="needs a value"):
        prompt.render()


@pytest.mark.parametrize("text", ["no front matter", "---\nfoo: 1\n---\nbody"])
def test_prompt_needs_a_version(text: str) -> None:
    with pytest.raises(prompts.PromptError):
        prompts.parse("x", text)


def test_unknown_prompt() -> None:
    with pytest.raises(prompts.PromptError, match="no prompt named"):
        prompts.load("does-not-exist")
