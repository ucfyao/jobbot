"""First drafts of the texts a person writes for the model: the work they want, and how letters are written.

One model call each. Nothing is saved here and nothing is cached: the person edits the draft and saves it.
Scoring marks a job down for breaking a hard limit, so a draft adds none the person has not stated.
"""

from __future__ import annotations

from pydantic import BaseModel

from jobbot.facts.readiness import Facts, has_text, without_comments
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError
from jobbot.settings import SearchSettings

STAGE = "import"  # like reading a CV: started by hand, so no daily cap
PROMPTS = {"preferences.md": "draft_wants", "cover_template.md": "draft_letter_style"}


class Draft(BaseModel):
    text: str


def _searches(search: SearchSettings) -> str:
    lines = []
    for query in search.active:
        place = search.place(query).text()
        remote = "remote too" if query.remote_ok else "not remote"
        lines.append("- " + ", ".join(part for part in (query.keywords.strip(), place, remote) if part))
    return "\n".join(lines) or "(none yet)"


async def draft_text(llm: LLM, name: str, facts: Facts, written: str) -> str:
    """A draft of the file `name`, which holds `written` now."""
    prompt = prompts.load("draft_input").render(
        masters="\n\n".join(f'<cv name="{slug}">\n{text}\n</cv>' for slug, text in facts.masters.items()),
        searches=_searches(facts.settings.search),
        location=facts.profile.location or "(not given)",
        written=without_comments(written) if has_text(written) else "(nothing yet)",
    )
    system = prompts.load(PROMPTS[name]).render()
    found = await llm.complete(STAGE, prompt, Draft, system=system, use_cache=False)
    if not found.text.strip():
        raise ProviderError("the reply was empty")
    return found.text.strip() + "\n"
