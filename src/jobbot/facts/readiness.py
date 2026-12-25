"""Whether the person's own facts are filled in, for the stages about to run.

The config check (server/config.py) says whether each file loads. This says whether what a stage needs
from the person is there: `jobbot init` writes every file empty, and nothing in them is ever guessed.
Every place that starts stages asks first, so a run never stops half way for want of a fact:
`jobbot run` and the stage commands, the dashboard's runs and redrafts, and the stages a review starts.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path

from pydantic import ValidationError

from jobbot import paths
from jobbot.domain.models import CandidateProfile
from jobbot.facts.profile import load_masters
from jobbot.settings import ConfigError, Settings, load_settings, load_yaml

PROFILE = "Settings → Profile"
CVS = "Settings → CVs & preferences"
FIND = "Run… → Find jobs"


@dataclass(frozen=True)
class Facts:
    """What the config files hold, read leniently."""

    profile: CandidateProfile
    masters: dict[str, str]
    preferences: str
    settings: Settings


@dataclass(frozen=True)
class Need:
    what: str  # where it lives: "profile.personal.email"
    label: str  # how the person calls it: "email"
    where: str  # where to fill it in
    why: str  # what needs it
    filled: Callable[[Facts], bool]


@dataclass(frozen=True)
class Missing:
    stage: str  # the first of the stages asked about that needs it
    key: str  # stable id ("email"), for the setup checklist
    what: str
    label: str
    where: str
    why: str

    def line(self) -> str:
        return f"{self.what}: {self.why} — fill it in under {self.where}"


_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)


def has_text(markdown: str) -> bool:
    """Whether a Markdown file says anything once its comments and headings are left out."""
    body = _COMMENT.sub("", markdown)
    return any(line.strip() and not line.lstrip().startswith("#") for line in body.splitlines())


def _rights(facts: Facts) -> dict[str, str]:
    rights = facts.profile.work_authorization.items()
    return {key: str(value).strip() for key, value in rights if str(value).strip()}


def _all_keywords(facts: Facts) -> bool:
    return all(query.keywords.strip() for query in facts.settings.search.active)


NEEDS: dict[str, Need] = {
    "name": Need(
        "profile.personal.first_name / last_name",
        "first and last name",
        PROFILE,
        "your name heads every CV and cover letter, and forms ask for both parts",
        lambda f: bool(f.profile.personal.first_name and f.profile.personal.last_name),
    ),
    "email": Need(
        "profile.personal.email",
        "email",
        PROFILE,
        "the contact line of every CV and form",
        lambda f: bool(f.profile.personal.email.strip()),
    ),
    "phone": Need(
        "profile.personal.phone_country_code / phone",
        "phone (country code and number)",
        PROFILE,
        "most application forms require it",
        lambda f: bool(f.profile.personal.phone_country_code and f.profile.personal.phone),
    ),
    "location": Need(
        "profile.personal.location",
        "location",
        PROFILE,
        "scoring and the CV header use it",
        lambda f: bool(f.profile.personal.location.strip()),
    ),
    "work_rights": Need(
        "profile.work_authorization",
        "work rights",
        PROFILE,
        "scoring checks what a posting asks of your work rights",
        lambda f: bool(_rights(f).get("status")),
    ),
    "sponsorship": Need(
        "profile.work_authorization.sponsorship_needed",
        "sponsorship (yes or no)",
        PROFILE,
        "forms ask whether you need visa sponsorship",
        lambda f: _rights(f).get("sponsorship_needed", "").lower() in ("yes", "no"),
    ),
    "skills": Need(
        "profile.skills_boundary",
        "skills",
        PROFILE,
        "a tailored CV lists only these skills",
        lambda f: any(f.profile.skills_boundary.values()),
    ),
    "masters": Need(
        "masters/",
        "a master CV",
        CVS,
        "every CV is tailored from one",
        lambda f: bool(f.masters),
    ),
    "preferences": Need(
        "preferences.md",
        "job preferences",
        CVS,
        "scoring reads what you want and avoid",
        lambda f: has_text(f.preferences),
    ),
    "searches": Need(
        "search.queries",
        "a search",
        FIND,
        "discover needs something to search for",
        lambda f: bool(f.settings.search.active) and _all_keywords(f),
    ),
    "country": Need(
        "search.where.country",
        "the country you look for work in",
        FIND,
        "every search is made in a country",
        lambda f: (
            bool(f.settings.search.where.country.strip())
            and all(f.settings.search.place(query).country.strip() for query in f.settings.search.active)
        ),
    ),
}

# What each stage needs from the person. Stages not listed (enrich, approve, track) need nothing.
STAGE_NEEDS: dict[str, tuple[str, ...]] = {
    "discover": ("searches", "country"),
    "score": ("name", "location", "work_rights", "masters", "preferences"),
    "draft": ("name", "email", "location", "skills", "masters"),
    "cover": ("name", "masters"),
    "apply": ("name", "email", "phone", "location", "work_rights", "sponsorship", "masters"),
}
# The stages `jobbot config check` and the setup checklist look at: everything a person will run.
CHECKED_STAGES = ("discover", "score", "draft", "cover", "apply")


def load_facts(config_dir: Path | None = None) -> Facts:
    """What the files hold. A file that is missing or does not load counts as empty: the config check
    reports it on its own."""
    folder = config_dir or paths.config_dir()
    profile_file = folder / "profile.yaml"
    try:
        profile = CandidateProfile()
        if profile_file.is_file():
            profile = CandidateProfile.model_validate(load_yaml(profile_file))
    except (ConfigError, ValidationError):
        profile = CandidateProfile()
    try:
        settings = load_settings(folder)
    except (ConfigError, ValidationError):
        settings = Settings()
    preferences = folder / "preferences.md"
    return Facts(
        profile=profile,
        masters=load_masters(folder / "masters"),
        preferences=preferences.read_text(encoding="utf-8") if preferences.is_file() else "",
        settings=settings,
    )


def missing(stages: Iterable[str], config_dir: Path | None = None) -> list[Missing]:
    """What these stages need that is not filled in: each fact once, under the first stage that needs it."""
    asked = [stage for stage in stages if stage in STAGE_NEEDS]
    if not asked:
        return []
    facts = load_facts(config_dir)
    found: dict[str, Missing] = {}
    for stage in asked:
        for key in STAGE_NEEDS[stage]:
            need = NEEDS[key]
            if key not in found and not need.filled(facts):
                found[key] = Missing(stage, key, need.what, need.label, need.where, need.why)
    return list(found.values())


@dataclass(frozen=True)
class Blockers:
    errors: list[str]  # files that do not load
    missing: list[Missing]  # facts not filled in (only looked at once every file loads)

    def __bool__(self) -> bool:
        return bool(self.errors or self.missing)

    def lines(self) -> list[str]:
        return [*self.errors, *(item.line() for item in self.missing)]

    def message(self) -> str:
        if self.errors:
            return "Fix the config first: " + "; ".join(self.errors)
        return "Fill these in first: " + "; ".join(item.label for item in self.missing)


def blockers(stages: Iterable[str], config_dir: Path | None = None) -> Blockers:
    """Everything that keeps these stages from starting: files that do not load, then facts not filled in."""
    from jobbot.server.config import ConfigDir  # server.config reads facts too: imported here, not on top

    folder = config_dir or paths.config_dir()
    errors = ConfigDir(folder).review().errors
    return Blockers(errors, [] if errors else missing(stages, folder))
