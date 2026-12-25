"""Checks on what the model wrote: banned words, fabricated skills, kept names, structure.

The checks are profile-driven (the skills boundary and the names a CV must keep come from profile.yaml).

Modes: strict (banned words are errors), normal (banned words are warnings), lenient (ignored).
Fabrication, kept names and model self-talk are always errors.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from jobbot.domain.models import CandidateProfile

if TYPE_CHECKING:
    from jobbot.facts.resume import TailoredResume

BANNED_WORDS: list[str] = [
    "passionate", "dedicated", "committed to",
    "utilizing", "utilize", "harnessing",
    "spearheaded", "spearhead", "orchestrated", "championed", "pioneered",
    "robust", "scalable solutions", "cutting-edge", "state-of-the-art", "best-in-class",
    "proven track record", "track record of success", "demonstrated ability",
    "strong communicator", "team player", "fast learner", "self-starter", "go-getter",
    "synergy", "cross-functional collaboration", "holistic",
    "transformative", "innovative solutions", "paradigm", "ecosystem",
    "proactive", "detail-oriented", "highly motivated",
    "seamless", "full lifecycle",
    "deep understanding", "extensive experience", "comprehensive knowledge",
    "thrives in", "excels at", "adept at", "well-versed in",
    "i am confident", "i believe", "i am excited",
    "plays a critical role", "instrumental in", "integral part of",
    "strong track record", "eager to", "eager",
    # Cover-letter-specific additions
    "this demonstrates", "this reflects", "i have experience with",
    "furthermore", "additionally", "moreover",
]  # fmt: skip

LLM_LEAK_PHRASES: list[str] = [
    "i am sorry", "i apologize", "i will try", "let me try",
    "i am at a loss", "i am truly sorry", "apologies for",
    "i keep fabricating", "i will have to admit", "one final attempt",
    "one last time", "if it fails again", "persistent errors",
    "i am having difficulty", "i made an error", "my mistake",
    "here is the corrected", "here is the revised", "here is the updated",
    "here is my", "below is the", "as requested",
    "note:", "disclaimer:", "important:",
    "i have rewritten", "i have removed", "i have fixed",
    "i have replaced", "i have updated", "i have corrected",
    "per your feedback", "based on your feedback", "as per the instructions",
    "the following resume", "the resume below",
    "the following cover letter", "the letter below",
]  # fmt: skip

# Tools far from a typical candidate's stack, and certifications, which cannot be stretched. A skill in
# the master or in the profile's skills boundary is never flagged.
FABRICATION_WATCHLIST: set[str] = {
    "c#", "c++", "golang", "rust", "ruby",
    "kotlin", "swift", "scala", "matlab",
    "spring", "django", "rails", "angular", "vue", "svelte",
    "certif", "certified", "pmp", "scrum master", "aws certified",
}  # fmt: skip


@dataclass
class Validation:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    @property
    def passed(self) -> bool:
        return not self.errors


def sanitize_text(text: str) -> str:
    """Auto-fix common model output issues instead of rejecting."""
    text = text.replace(" — ", ", ").replace("—", ", ")  # em dash -> comma
    text = text.replace("–", "-")  # en dash -> hyphen
    text = text.replace("“", '"').replace("”", '"')
    text = text.replace("‘", "'").replace("’", "'")
    return text.strip()


def allowed_skills(profile: CandidateProfile) -> set[str]:
    return {skill.lower().strip() for items in profile.skills_boundary.values() for skill in items}


def _names(master: str, skill: str) -> bool:
    """Whether the master names `skill`, from the start of a word ("trust" does not name rust)."""
    return re.search(rf"(?<![a-z0-9]){re.escape(skill)}", master.lower()) is not None


def added_skills(data: TailoredResume, profile: CandidateProfile, master: str = "") -> list[str]:
    """Skills the CV lists that neither the profile's skills boundary nor the master names: added for the
    job as learnable stretches. They are allowed, and each is shown to the person in review."""
    allowed = allowed_skills(profile)
    source = f" {_plain(master)} "
    found: list[str] = []
    for row in data.skills:
        for item in re.split(r"[,()]", row.items):
            name = item.strip()
            if not name or name.lower() in allowed or name in found:
                continue
            if f" {_plain(name)} " not in source:
                found.append(name)
    return found


def _banned(text: str, master: str = "") -> list[str]:
    """Banned words in `text`, except those the person's own master uses ("dedicated servers")."""
    own = master.lower()
    found = [word for word in BANNED_WORDS if re.search(r"\b" + re.escape(word) + r"\b", text)]
    return [word for word in found if not re.search(r"\b" + re.escape(word) + r"\b", own)]


def _leaks(text: str) -> list[str]:
    return [phrase for phrase in LLM_LEAK_PHRASES if phrase in text]


def _plain(text: str) -> str:
    """Lowercase words only, so markdown emphasis or punctuation in the master does not matter."""
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def validate_resume(
    data: TailoredResume, profile: CandidateProfile, mode: str = "normal", master: str = ""
) -> Validation:
    """Every field checked; certifications and publications must come from the master."""
    result = Validation()
    for name in ("title", "summary", "skills", "experience", "education"):
        if not getattr(data, name):
            result.errors.append(f"Missing required field: {name}")
    if result.errors:
        return result

    allowed = allowed_skills(profile)
    skills_text = " ".join(f"{row.category} {row.items}" for row in data.skills).lower()
    for fake in sorted(FABRICATION_WATCHLIST):
        if len(fake) > 2 and fake not in allowed and fake in skills_text and not _names(master, fake):
            result.errors.append(f"Fabricated skill: '{fake}'")
    if added := added_skills(data, profile, master):
        result.warnings.append(f"Added for this job (not in your profile or master CVs): {', '.join(added)}")

    facts = profile.resume_facts
    for company in facts.preserved_companies:
        if not any(company.lower() in f"{e.header} {e.subtitle}".lower() for e in data.experience):
            result.errors.append(f"Company '{company}' missing from experience")
    for project in facts.preserved_projects:
        if not any(project.lower() in f"{e.header} {e.subtitle}".lower() for e in data.projects):
            result.errors.append(f"Project '{project}' missing from projects")
    if facts.preserved_school and facts.preserved_school.lower() not in data.education.lower():
        result.errors.append(f"Education '{facts.preserved_school}' missing")

    if master:
        source = _plain(master)
        for item in (*data.certifications, *data.publications):
            if _plain(item) not in source:
                result.errors.append(f"Not in the base resume: '{item}'")

    parts = [data.summary] + [b for e in (*data.experience, *data.projects) for b in e.bullets]
    text = " ".join(parts).lower()
    if leaks := _leaks(text):
        result.errors.append(f"LLM self-talk: '{leaks[0]}'")
    if mode != "lenient" and (banned := _banned(text, master)):
        message = f"Banned words: {', '.join(banned[:5])}"
        (result.errors if mode == "strict" else result.warnings).append(message)
    return result


def validate_cover_letter(text: str, mode: str = "normal", master: str = "") -> Validation:
    """A cover letter's checks; words the master itself uses are not flagged."""
    result = Validation()
    lower = text.lower()
    if "—" in text or "–" in text:
        result.errors.append("Contains em dash or en dash.")
    if mode != "lenient" and (banned := _banned(lower, master)):
        message = f"Banned words: {', '.join(banned[:5])}"
        (result.errors if mode == "strict" else result.warnings).append(message)
    words = len(text.split())
    if mode == "strict" and words > 300:
        result.errors.append(f"Too long ({words} words). Max 300.")
    elif mode == "normal" and words > 325:
        result.warnings.append(f"Long ({words} words). Target 300.")
    if leaks := _leaks(lower):
        result.errors.append(f"LLM self-talk: '{leaks[0]}'")
    if not text.strip().lower().startswith(("dear", "hi ")):
        result.errors.append("Must start with a greeting ('Dear ...')")
    return result
