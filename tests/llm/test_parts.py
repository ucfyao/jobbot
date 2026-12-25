"""Schema conversion, quota guard, cache and prompt files."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from pydantic import BaseModel

from jobbot.db import usage
from jobbot.db.connect import connect
from jobbot.llm import prompts
from jobbot.llm.cache import Cache
from jobbot.llm.quota import QuotaExceeded, QuotaGuard
from jobbot.llm.schema import json_schema, strict_json_schema
from jobbot.llm.usage import Attempt, LimitWindow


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


NOON = datetime(2026, 12, 19, 12).astimezone()


def guard_at(conn: sqlite3.Connection, now: datetime, **caps: int) -> QuotaGuard:
    return QuotaGuard(conn, caps, now=lambda: now)


def test_quota_caps_each_stage(conn: sqlite3.Connection) -> None:
    guard = guard_at(conn, NOON, score_jobs=2)
    guard.check("score_jobs", "claude")
    guard.record("score_jobs", "claude")
    # A failed one, with the other program, counts.
    guard.record("score_jobs", "codex", Attempt("error", error="Timed out"))
    assert guard.remaining("score_jobs") == 0
    with pytest.raises(QuotaExceeded, match="daily cap of 2"):
        guard.check("score_jobs", "claude")
    guard.check("tailor_cvs", "claude")  # no cap configured
    assert guard.remaining("tailor_cvs") is None


@pytest.mark.parametrize(("full", "other"), [("claude", "codex"), ("codex", "claude")])
def test_a_limit_stops_its_program_until_it_resets(conn: sqlite3.Connection, full: str, other: str) -> None:
    back = NOON + timedelta(hours=4, minutes=20)
    guard_at(conn, NOON).record("tailor_cvs", full, Attempt("limit", resets_at=back))
    guard = guard_at(conn, NOON + timedelta(hours=1))
    with pytest.raises(QuotaExceeded, match=f"{full.capitalize()} limit reached, back at 16:20$"):
        guard.check("score_jobs", full)  # any stage that uses it
    guard.check("score_jobs", other)
    guard_at(conn, back).check("score_jobs", full)


def test_a_limit_with_no_time_ends_the_next_day(conn: sqlite3.Connection) -> None:
    guard_at(conn, NOON).record("tailor_cvs", "claude", Attempt("limit"))
    with pytest.raises(QuotaExceeded):
        guard_at(conn, NOON.replace(hour=23, minute=59)).check("score_jobs", "claude")
    guard_at(conn, NOON.replace(day=20, hour=0)).check("score_jobs", "claude")


def test_a_limit_with_no_time_ends_when_the_full_window_does(conn: sqlite3.Connection) -> None:
    soon, late = NOON + timedelta(hours=2), NOON + timedelta(days=3)
    guard_at(conn, NOON).record(
        "tailor_cvs",
        "claude",
        Attempt("limit", windows=[LimitWindow(300, 40, soon), LimitWindow(10080, 100, late)]),
    )
    with pytest.raises(QuotaExceeded, match="back at Tue 22 Dec 12:00"):
        guard_at(conn, NOON + timedelta(days=2)).check("score_jobs", "claude")
    guard_at(conn, late).check("score_jobs", "claude")


def test_a_program_asked_for_its_limits_may_go_on(conn: sqlite3.Connection) -> None:
    guard = guard_at(conn, NOON)
    guard.record("tailor_cvs", "codex", Attempt("limit"))
    guard.learn("codex", [])  # it did not say
    with pytest.raises(QuotaExceeded, match="Sun 20 Dec 00:00"):
        guard.check("tailor_cvs", "codex")
    guard.learn("codex", [LimitWindow(300, 100, NOON + timedelta(hours=1))])
    with pytest.raises(QuotaExceeded, match="back at 13:00"):
        guard.check("tailor_cvs", "codex")
    guard.learn("codex", [LimitWindow(300, 3, NOON + timedelta(hours=5))])
    guard.check("tailor_cvs", "codex")


def test_old_calls_are_let_go_and_an_older_database_opens(tmp_path: Path) -> None:
    path = tmp_path / "jobbot.db"
    conn = connect(path)
    for days in (89, 91):
        guard_at(conn, datetime.now(UTC) - timedelta(days=days)).record("score_jobs", "claude")
    conn.close()
    conn = connect(path)
    assert len(usage.recent_calls(conn)) == 1
    conn.execute("DROP TABLE model_calls")  # as before they were kept
    conn.execute("DROP TABLE provider_limits")
    conn.close()
    conn = connect(path)
    guard_at(conn, NOON).check("score_jobs", "claude")
    assert usage.recent_calls(conn) == []
    conn.close()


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
