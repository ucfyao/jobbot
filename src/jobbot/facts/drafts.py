"""What the model can propose from a person's CVs: the work they want, how letters are written, and searches.

One model call each. Nothing is saved here and nothing is cached: the person edits or picks, then saves.
Scoring marks a job down for breaking a hard limit, so a draft adds none the person has not stated.
"""

from __future__ import annotations

from pydantic import BaseModel

from jobbot.facts.readiness import Facts, has_text, without_comments
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError
from jobbot.settings import SearchSettings

CALL = "read_your_cv"  # like reading a CV: started by hand, so no daily cap
MAX_SEARCHES = 5  # each one more finds more postings to score
PROMPTS = {"preferences.md": "draft_wants", "cover_template.md": "draft_letter_style"}


class Draft(BaseModel):
    text: str


class SuggestedSearch(BaseModel):
    title: str
    cv: str  # the name of the CV that fits it best


class Suggestions(BaseModel):
    searches: list[SuggestedSearch]


def _searches(search: SearchSettings) -> str:
    lines = []
    for query in search.active:
        place = search.place(query).text()
        remote = "remote too" if query.remote_ok else "not remote"
        lines.append("- " + ", ".join(part for part in (query.keywords.strip(), place, remote) if part))
    return "\n".join(lines) or "(none yet)"


def _material(facts: Facts, written: str) -> str:
    return prompts.load("draft_input").render(
        masters="\n\n".join(f'<cv name="{slug}">\n{text}\n</cv>' for slug, text in facts.masters.items()),
        searches=_searches(facts.settings.search),
        location=facts.profile.location or "(not given)",
        written=without_comments(written) if has_text(written) else "(nothing yet)",
    )


async def draft_text(llm: LLM, name: str, facts: Facts, written: str) -> str:
    """A draft of the file `name`, which holds `written` now."""
    system = prompts.load(PROMPTS[name]).render()
    found = await llm.complete(CALL, _material(facts, written), Draft, system=system, use_cache=False)
    if not found.text.strip():
        raise ProviderError("the reply was empty")
    return found.text.strip() + "\n"


async def suggest_searches(llm: LLM, facts: Facts) -> list[SuggestedSearch]:
    """Job titles to search for, none of them searched already, whether that search is on or off."""
    system = prompts.load("suggest_searches").render()
    prompt = _material(facts, facts.preferences)
    off = [q.keywords.strip() for q in facts.settings.search.queries if not q.enabled]
    if off:
        prompt += "\n=== Searches they have turned off (do not suggest these) ===\n" + "\n".join(off) + "\n"
    found = await llm.complete(CALL, prompt, Suggestions, system=system, use_cache=False)
    seen = {query.keywords.strip().casefold() for query in facts.settings.search.queries}
    fresh: list[SuggestedSearch] = []
    for item in found.searches:
        title = " ".join(item.title.split())
        if not title or title.casefold() in seen:
            continue
        seen.add(title.casefold())
        fresh.append(SuggestedSearch(title=title, cv=item.cv if item.cv in facts.masters else ""))
    return fresh[:MAX_SEARCHES]
