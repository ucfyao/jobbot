"""Find the apply link of a LinkedIn external-apply job on the company's own job board.

LinkedIn's logged-out page never shows the external link. Many companies post the same job on a
public Greenhouse, Lever or Ashby board whose slug is just the company name, so a few cheap API
requests often find it without a browser. A board counts only if it lists a job with the same title
(and, for Greenhouse, which names its company, the same company). What is not found here is read
from the logged-in LinkedIn page when applying.
"""

from __future__ import annotations

import re

from jobbot.domain.fingerprint import normalize_company, normalize_title
from jobbot.domain.models import RawJob
from jobbot.settings import Board
from jobbot.sources.ats_boards import FETCHERS
from jobbot.sources.base import SourceError
from jobbot.sources.common import Http


def slug_guesses(company: str) -> list[str]:
    """Board slugs to try: "The Culture Amp (CA)" -> ["cultureamp", "culture-amp", "culture"]."""
    words = re.findall(r"[a-z0-9]+", normalize_company(re.sub(r"\(.*?\)", " ", company)))
    if words and words[0] == "the" and len(words) > 1:
        words = words[1:]
    if not words:
        return []
    guesses = ["".join(words), "-".join(words)]
    if len(words) > 1 and len(words[0]) >= 4:
        guesses.append(words[0])  # "Palantir Technologies" -> palantir
    return list(dict.fromkeys(guesses))


class BoardFinder:
    def __init__(self, http: Http) -> None:
        self.http = http
        self._boards: dict[str, list[RawJob]] = {}

    async def _company_jobs(self, company: str) -> list[RawJob]:
        key = normalize_company(company)
        if key not in self._boards:
            jobs: list[RawJob] = []
            guesses = slug_guesses(company)
            for fetch in FETCHERS.values():
                for slug in guesses:
                    try:
                        found = await fetch(self.http, Board(slug=slug))
                    except (SourceError, KeyError, ValueError, TypeError):
                        continue
                    found = [job for job in found if _same_company(job, company)]
                    if found:
                        jobs += found
                        break  # this vendor's board is found; try the next vendor
            self._boards[key] = jobs
        return self._boards[key]

    async def find(self, company: str, title: str) -> RawJob | None:
        """The board posting with the same title, or None."""
        wanted = normalize_title(title)
        for job in await self._company_jobs(company):
            if normalize_title(job.title) == wanted:
                return job
        return None


def _same_company(job: RawJob, company: str) -> bool:
    # Greenhouse names the board's company; Lever and Ashby boards are named after the slug guessed
    # from the company, so they agree by construction.
    if job.source != "greenhouse":
        return True
    return normalize_company(job.company) == normalize_company(company)
