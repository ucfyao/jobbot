"""Greenhouse, Lever and Ashby public job board APIs, for the companies listed in employers.yaml.

Each board is fetched once per run (all its postings in one request) and matched against every query.
A board that fails is reported and skipped; the source only fails when every board does.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable

from jobbot.domain.models import Platform, RawJob
from jobbot.settings import Board, Employers, SearchQuery
from jobbot.sources.base import SourceError
from jobbot.sources.common import Http, html_to_text, matches, parse_time, unescape_html

GREENHOUSE_URL = "https://boards-api.greenhouse.io/v1/boards/{slug}/jobs"
LEVER_URL = "https://api.lever.co/v0/postings/{slug}"
ASHBY_URL = "https://api.ashbyhq.com/posting-api/job-board/{slug}"

Fetch = Callable[[Board], Awaitable[list[RawJob]]]


def greenhouse_job(board: Board, item: dict) -> RawJob:
    return RawJob(
        source="greenhouse",
        source_id=str(item["id"]),
        platform=Platform.GREENHOUSE,
        url=item["absolute_url"],
        apply_url=item["absolute_url"],
        title=item.get("title", "").strip(),
        company=board.name or item.get("company_name") or board.company,
        location=(item.get("location") or {}).get("name", ""),
        description=html_to_text(unescape_html(item.get("content"))),
        posted_at=parse_time(item.get("first_published") or item.get("updated_at")),
        extra={"board": board.slug},
    )


def lever_job(board: Board, item: dict) -> RawJob:
    sections = [item.get("description", "")]
    sections += [
        f"<h3>{part.get('text', '')}</h3><ul>{part.get('content', '')}</ul>" for part in item.get("lists", [])
    ]
    sections.append(item.get("additional", ""))
    categories = item.get("categories") or {}
    workplace = item.get("workplaceType") or None
    return RawJob(
        source="lever",
        source_id=item["id"],
        platform=Platform.LEVER,
        url=item["hostedUrl"],
        apply_url=item.get("applyUrl") or item["hostedUrl"],
        title=item.get("text", "").strip(),
        company=board.company,
        location=categories.get("location", ""),
        description=html_to_text("".join(sections)),
        work_mode=workplace if workplace != "unspecified" else None,
        posted_at=parse_time(item.get("createdAt")),
        extra={
            "board": board.slug,
            "commitment": categories.get("commitment"),
            "team": categories.get("team"),
        },
    )


def ashby_job(board: Board, item: dict) -> RawJob:
    locations = [item.get("location", "")] + [
        extra.get("location", "") for extra in item.get("secondaryLocations") or []
    ]
    compensation = item.get("compensation") or {}
    return RawJob(
        source="ashby",
        source_id=item["id"],
        platform=Platform.ASHBY,
        url=item["jobUrl"],
        apply_url=item.get("applyUrl") or item["jobUrl"],
        title=item.get("title", "").strip(),
        company=board.company,
        location=" / ".join(location for location in locations if location),
        description=html_to_text(item.get("descriptionHtml")) or item.get("descriptionPlain", ""),
        salary=compensation.get("compensationTierSummary")
        or compensation.get("scrapeableCompensationSalarySummary"),
        work_mode="remote" if item.get("isRemote") else (item.get("workplaceType") or "").lower() or None,
        posted_at=parse_time(item.get("publishedAt")),
        extra={"board": board.slug, "employment_type": item.get("employmentType")},
    )


class AtsBoardsSource:
    name = "ats_boards"

    def __init__(self, http: Http, employers: Employers) -> None:
        self.http = http
        self.employers = employers
        self.warnings: list[str] = []
        self._boards: dict[tuple[str, str], list[RawJob]] = {}
        self._failed: set[tuple[str, str]] = set()

    async def _greenhouse(self, board: Board) -> list[RawJob]:
        data = await self.http.get_json(GREENHOUSE_URL.format(slug=board.slug), params={"content": "true"})
        return [greenhouse_job(board, item) for item in data.get("jobs", [])]

    async def _lever(self, board: Board) -> list[RawJob]:
        data = await self.http.get_json(LEVER_URL.format(slug=board.slug), params={"mode": "json"})
        return [lever_job(board, item) for item in data]

    async def _ashby(self, board: Board) -> list[RawJob]:
        data = await self.http.get_json(
            ASHBY_URL.format(slug=board.slug), params={"includeCompensation": "true"}
        )
        return [ashby_job(board, item) for item in data.get("jobs", []) if item.get("isListed", True)]

    def _all(self) -> list[tuple[str, Board, Fetch]]:
        boards: list[tuple[str, Board, Fetch]] = []
        boards += [("greenhouse", board, self._greenhouse) for board in self.employers.greenhouse]
        boards += [("lever", board, self._lever) for board in self.employers.lever]
        boards += [("ashby", board, self._ashby) for board in self.employers.ashby]
        return boards

    async def board(self, kind: str, board: Board, fetch: Fetch) -> list[RawJob]:
        key = (kind, board.slug)
        if key not in self._boards and key not in self._failed:
            try:
                self._boards[key] = await fetch(board)
            except (SourceError, KeyError, ValueError) as error:
                self._failed.add(key)
                self.warnings.append(f"{kind} board '{board.slug}': {error}")
        return self._boards.get(key, [])

    async def search(self, query: SearchQuery, *, limit: int) -> list[RawJob]:
        boards = self._all()
        found: list[RawJob] = []
        for kind, board, fetch in boards:
            for job in await self.board(kind, board, fetch):
                if matches(query, job.title, job.location, remote=job.work_mode == "remote"):
                    found.append(job)
        if boards and len(self._failed) == len(boards):
            raise SourceError("every configured job board failed")
        return found[:limit]
