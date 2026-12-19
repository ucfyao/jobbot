from __future__ import annotations

from datetime import UTC, datetime

import httpx
import pytest

from jobbot.settings import SearchQuery
from jobbot.sources.base import SourceError
from jobbot.sources.common import (
    excluded_title,
    html_to_text,
    location_matches,
    parse_time,
    title_matches,
)
from tests.sources.conftest import mock_http

SYDNEY = SearchQuery(keywords="Full Stack Engineer", location="Sydney, New South Wales, Australia")


@pytest.mark.parametrize(
    ("title", "ok"),
    [
        ("Senior Full-Stack Engineer", True),
        ("Full Stack Software Engineer", True),
        ("Backend Engineer", False),
    ],
)
def test_title_needs_every_keyword(title: str, ok: bool) -> None:
    assert title_matches(SYDNEY.keywords, title) is ok


@pytest.mark.parametrize(
    ("location", "remote", "ok"),
    [
        ("Sydney, NSW", False, True),
        ("Melbourne, Australia", False, False),
        ("Remote - Australia", False, True),
        ("Australia", True, True),
        ("Remote", False, True),
        ("US - Remote", True, False),
        ("", False, True),
    ],
)
def test_location_rules(location: str, remote: bool, ok: bool) -> None:
    assert location_matches(SYDNEY, location, remote=remote) is ok


def test_remote_needs_the_query_to_allow_it() -> None:
    onsite_only = SYDNEY.model_copy(update={"remote_ok": False})
    assert not location_matches(onsite_only, "Remote - Australia")


def test_excluded_title_matches_whole_words() -> None:
    assert excluded_title("Graduate Software Engineer", ["graduate"])
    assert excluded_title("Head of Engineering", ["head of"])
    assert not excluded_title("Internal Tools Engineer", ["intern"])


def test_parse_time() -> None:
    assert parse_time("2026-12-18") == datetime(2026, 12, 18, tzinfo=UTC)
    assert parse_time("2026-10-20T18:40:39-04:00") is not None
    assert parse_time(1786469891368) == datetime.fromtimestamp(1786469891.368, tz=UTC)
    assert parse_time("Posted 3 Days Ago") is None
    assert parse_time(None) is None


def test_html_to_text_keeps_structure() -> None:
    text = html_to_text("<h2>About</h2><p>We build.</p><ul><li>Python</li><li>Go</li></ul><img src='x'>")
    assert "## About" in text and "- Python" in text and "img" not in text


async def test_http_retries_rate_limits_and_bot_checks() -> None:
    replies = iter(
        [httpx.Response(429), httpx.Response(200, text="CHALLENGE"), httpx.Response(200, text="ok")]
    )
    http = mock_http(lambda _: next(replies))
    assert await http.get_text("https://x.test", blocked=lambda t: t == "CHALLENGE") == "ok"


async def test_http_gives_up() -> None:
    http = mock_http(lambda _: httpx.Response(503), retries=1)
    with pytest.raises(SourceError, match="HTTP 503 after 2 tries"):
        await http.get_text("https://x.test")


async def test_http_does_not_retry_client_errors() -> None:
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(404)

    with pytest.raises(SourceError, match="HTTP 404"):
        await mock_http(handler).get_json("https://x.test")
    assert len(calls) == 1
