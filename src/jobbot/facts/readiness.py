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
from jobbot.domain.stages import Stage, title
from jobbot.facts.profile import load_masters
from jobbot.settings import ConfigError, Settings, load_settings, load_yaml

ABOUT = "Settings → About you"
SCORE = f"Run → {title(Stage.SCORE_JOBS)}"
FIND = f"Run → {title(Stage.FIND_JOBS)}"


@dataclass(frozen=True)
class Facts:
    """What the config files hold, read leniently."""

    profile: CandidateProfile
    masters: dict[str, str]
    preferences: str
    settings: Settings


@dataclass(frozen=True)
class Need:
    what: str  # where it lives: "profile.email"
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


def without_comments(markdown: str) -> str:
    return _COMMENT.sub("", markdown).strip()


def has_text(markdown: str) -> bool:
    """Whether a Markdown file says anything once its comments and headings are left out."""
    body = without_comments(markdown)
    return any(line.strip() and not line.lstrip().startswith("#") for line in body.splitlines())


def _all_keywords(facts: Facts) -> bool:
    return all(query.keywords.strip() for query in facts.settings.search.active)


NEEDS: dict[str, Need] = {
    "name": Need(
        "profile.first_name / last_name",
        "first and last name",
        ABOUT,
        "your name heads every CV and cover letter, and forms ask for both parts",
        lambda f: bool(f.profile.first_name and f.profile.last_name),
    ),
    "email": Need(
        "profile.email",
        "email",
        ABOUT,
        "the contact line of every CV and form",
        lambda f: bool(f.profile.email.strip()),
    ),
    "phone": Need(
        "profile.phone_country_code / phone",
        "phone (country code and number)",
        ABOUT,
        "most application forms require it",
        lambda f: bool(f.profile.phone_country_code and f.profile.phone),
    ),
    "masters": Need(
        "masters/",
        "a CV",
        ABOUT,
        "every CV is tailored from one",
        lambda f: bool(f.masters),
    ),
    "preferences": Need(
        "preferences.md",
        "job preferences",
        SCORE,
        "scoring reads what you want and avoid",
        lambda f: has_text(f.preferences),
    ),
    "searches": Need(
        "search.queries",
        "a job title to search for",
        FIND,
        "finding jobs needs something to search for",
        lambda f: bool(f.settings.search.active) and _all_keywords(f),
    ),
    "country": Need(
        "search.country",
        "the country you look for work in",
        FIND,
        "every search is made in a country",
        lambda f: (
            bool(f.settings.search.country.strip())
            and all(f.settings.search.place(query).country.strip() for query in f.settings.search.active)
        ),
    ),
}

# What each stage needs from the person. Stages not listed need nothing.
STAGE_NEEDS: dict[str, tuple[str, ...]] = {
    Stage.FIND_JOBS: ("searches", "country"),
    Stage.SCORE_JOBS: ("name", "masters", "preferences"),
    Stage.TAILOR_CVS: ("name", "email", "masters"),
    Stage.WRITE_COVER_LETTERS: ("name", "masters"),
    Stage.APPLY_TO_JOBS: ("name", "email", "phone", "masters"),
}
# The stages `jobbot config check` and the setup checklist look at: everything a person will run.
CHECKED_STAGES = tuple(STAGE_NEEDS)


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
