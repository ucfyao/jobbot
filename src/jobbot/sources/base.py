"""The Source protocol: one module per platform finds postings and returns RawJob."""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from jobbot.domain.models import RawJob
from jobbot.settings import SearchQuery


class SourceError(RuntimeError):
    """A source could not run (network, layout change, blocked). Other sources keep going."""


@runtime_checkable
class Source(Protocol):
    name: str

    async def search(self, query: SearchQuery, *, limit: int) -> list[RawJob]:
        """Up to `limit` postings for one query. Raise SourceError when the source itself fails."""
        ...
