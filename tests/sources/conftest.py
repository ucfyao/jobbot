from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import httpx

from jobbot.sources.common import Http

FIXTURES = Path(__file__).resolve().parents[1] / "fixtures"


def fixture(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


async def no_sleep(_: float) -> None:
    return None


def mock_http(handler: Callable[[httpx.Request], httpx.Response], retries: int = 2) -> Http:
    """An Http whose requests go to `handler` instead of the network, with no waiting."""
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return Http(client, retries=retries, sleep=no_sleep)


CHALLENGE = (
    '<html><head>\n    <meta http-equiv="refresh" content="1;url=https://www.linkedin.com" />\n'
    "<script>var _0x26bb58=_0x3a5d;</script></head></html>"
)
