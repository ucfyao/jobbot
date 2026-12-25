"""The candidate's own material, all under the config directory:

- profile.yaml: contact details, work rights and what else forms ask
- masters/*.md: one or more master CVs; scoring picks one per job as the base for tailoring
- preferences.md: free text on what jobs are wanted, given to scoring
- cv_template.md, cover_template.md: optional instructions for tailored CVs and for cover letters

jobbot never decides which is right: when a master does not hold the name in the profile,
`master_warnings` says so, for the user to fix.
"""

from __future__ import annotations

from pathlib import Path

from jobbot import paths
from jobbot.domain.models import CandidateProfile
from jobbot.settings import ConfigError, load_yaml


class Material:
    def __init__(
        self,
        profile: CandidateProfile,
        masters: dict[str, str],
        preferences: str = "",
        cover_template: str = "",
        cv_template: str = "",
    ) -> None:
        self.profile = profile
        self.masters = masters
        self.preferences = preferences
        self.cover_template = cover_template
        self.cv_template = cv_template


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8").strip() if path.is_file() else ""


def load_masters(folder: Path) -> dict[str, str]:
    """Every masters/<slug>.md that has text, by slug (the file name)."""
    if not folder.is_dir():
        return {}
    masters = {path.stem.lower(): _read(path) for path in sorted(folder.glob("*.md"))}
    return {slug: text for slug, text in masters.items() if text}


def load_material(config_dir: Path | None = None) -> Material:
    folder = config_dir or paths.config_dir()
    profile_file = folder / "profile.yaml"
    if not profile_file.is_file():
        raise ConfigError(f"no {profile_file}: run `jobbot init`, then fill it in (Settings)")
    profile = CandidateProfile.model_validate(load_yaml(profile_file))
    masters = load_masters(folder / "masters")
    if not masters:
        raise ConfigError(f"no master CV in {folder / 'masters'}: add at least one <name>.md")
    return Material(
        profile,
        masters,
        _read(folder / "preferences.md"),
        _read(folder / "cover_template.md"),
        _read(folder / "cv_template.md"),
    )


def master_warnings(material: Material) -> list[str]:
    """The masters that lack the name in the profile. The user fixes the master or the profile."""
    warnings: list[str] = []
    name = material.profile.full_name
    for slug, text in material.masters.items():
        if name and name.lower() not in text.lower():
            warnings.append(f"master '{slug}' does not hold the name '{name}' from profile.yaml")
    return warnings


def candidate_context(profile: CandidateProfile) -> str:
    """The structured facts a posting's requirements may hinge on
    (work rights, location, availability), which a CV alone does not carry."""
    facts = {
        "location": profile.location,
        "work rights": profile.work_rights,
        "needs visa sponsorship": profile.needs_sponsorship,
        "notice period": profile.notice_period,
    }
    return "\n".join(f"{name}: {value}" for name, value in facts.items() if value.strip()) or "none given"


def contact_facts(profile: CandidateProfile) -> str:
    """Name, phone and address as forms ask for them, for the form agent."""
    me = profile
    lines = [
        f"first name: {me.first_name}",
        f"last name: {me.last_name}",
        f"full name: {me.full_name}",
        f"email: {me.email}",
        f"phone, international (one field): {me.phone_international}",
        f"phone country code (when asked apart): {me.phone_country_code}",
        f"phone without the country code: {me.phone_digits}",
    ]
    lines += [
        f"address {key.replace('_', ' ')}: {getattr(me, key)}"
        for key in ("street", "city", "region", "postal_code", "country")
    ]
    return "\n".join(line for line in lines if not line.endswith(": "))
