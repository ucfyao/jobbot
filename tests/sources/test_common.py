from __future__ import annotations

from datetime import UTC, datetime

import httpx
import pytest

from jobbot.settings import LocationFilters, SearchSettings
from jobbot.sources.base import SourceError
from jobbot.sources.common import exclusion_reason, html_to_text, location_ok, parse_time
from tests.sources.conftest import mock_http

SYDNEY = LocationFilters(accept_patterns=["Sydney", "NSW", "Australia"], reject_patterns=["Melbourne only"])


@pytest.mark.parametrize(
    ("location", "ok"),
    [
        ("Sydney, NSW", True),
        ("Melbourne, Australia", True),  # accepted by "Australia" as a substring
        ("Melbourne only, Australia", False),
        ("Singapore", False),
        ("US - Remote", True),  # remote always passes
        ("", True),
    ],
)
def test_location_ok(location: str, ok: bool) -> None:
    assert location_ok(location, SYDNEY) is ok


def test_no_accept_patterns_means_no_location_filter() -> None:
    assert location_ok("Singapore", LocationFilters())


def test_exclusion_reason() -> None:
    search = SearchSettings(
        exclude_titles=["graduate"], exclude_companies=["Acme"], exclude_description_terms=["citizen"]
    )
    assert exclusion_reason("Graduate Engineer", "X", "", search) == "excluded title: graduate"
    assert exclusion_reason("Engineer", "ACME Pty Ltd", "", search) == "excluded company: Acme"
    assert (
        exclusion_reason("Engineer", "X", "Australian citizens only", search)
        == "excluded requirement: citizen"
    )
    assert exclusion_reason("Engineer", "X", "", search) is None


def test_parse_time() -> None:
    assert parse_time("2026-12-18") == datetime(2026, 12, 18, tzinfo=UTC)
    assert parse_time("2026-10-20T18:40:39-04:00") is not None
    assert parse_time(1786469891368) == datetime.fromtimestamp(1786469891.368, tz=UTC)
    assert parse_time("Posted 3 Days Ago") is None
    assert parse_time(None) is None


def test_html_to_text_keeps_structure() -> None:
    text = html_to_text("<h2>About</h2><p>We build.</p><ul><li>Python</li><li>Go</li></ul><img src='x'>")
    assert "## About" in text and "- Python" in text and "img" not in text


async def test_http_retries_rate_limits_and_server_errors() -> None:
    replies = iter([httpx.Response(429), httpx.Response(502), httpx.Response(200, text="ok")])
    http = mock_http(lambda _: next(replies))
    assert await http.get_text("https://x.test") == "ok"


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


async def test_http_retries_a_page_that_is_not_json() -> None:
    page = httpx.Response(200, text="<html>Please wait</html>", headers={"content-type": "text/html"})
    replies = iter([page, httpx.Response(200, json={"total": 1})])
    http = mock_http(lambda _: next(replies))
    assert await http.post_json("https://x.test", {}) == {"total": 1}
    http = mock_http(lambda _: page, retries=1)
    with pytest.raises(SourceError, match=r"not JSON \(text/html\) after 2 tries"):
        await http.get_json("https://x.test")


def test_the_location_filter_comes_from_the_searches_unless_it_is_set() -> None:
    from jobbot.settings import SearchQuery

    queries = [
        SearchQuery(keywords="Engineer", location="Sydney, New South Wales, Australia"),
        SearchQuery(keywords="Developer", location="Melbourne"),
    ]
    derived = SearchSettings(queries=queries).location_filter()
    assert derived.accept_patterns == ["Sydney", "New South Wales", "Australia", "Melbourne"]
    assert location_ok("Parramatta, New South Wales", derived)
    assert not location_ok("London, UK", derived)
    assert location_ok("Remote", derived)  # remote still passes

    rejecting = SearchSettings(queries=queries, location=LocationFilters(reject_patterns=["Melbourne"]))
    assert not location_ok("Melbourne VIC", rejecting.location_filter())  # a reject list still applies

    set_by_hand = SearchSettings(queries=queries, location=LocationFilters(accept_patterns=["Brisbane"]))
    assert set_by_hand.location_filter().accept_patterns == ["Brisbane"]

    assert SearchSettings().location_filter().accept_patterns == []  # no searches: every place passes
