"""The candidate's own material, all under the config directory:

- profile.yaml: contact details, work rights, the skills boundary and what a CV must keep (ApplyPilot profile)
- masters/*.md: one or more master CVs; scoring picks one per job as the base for tailoring (v1)
- preferences.md: free text on what jobs are wanted, given to scoring (v1)
- cover_template.md: optional style guide for cover letters (v1)

jobbot never decides which master is right. When masters disagree with each other or with the
profile (a company one master has and another lacks), `master_warnings` says so, for the user to fix.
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
    ) -> None:
        self.profile = profile
        self.masters = masters
        self.preferences = preferences
        self.cover_template = cover_template


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8").strip() if path.is_file() else ""


def load_masters(folder: Path) -> dict[str, str]:
    """Every masters/<slug>.md that has text, by slug (the file name)."""
    if not folder.is_dir():
        return {}
    masters = {path.stem.lower(): _read(path) for path in sorted(folder.glob("*.md"))}
    return {slug: text for slug, text in masters.items() if text and not slug.endswith(".example")}


def load_material(config_dir: Path | None = None) -> Material:
    folder = config_dir or paths.config_dir()
    profile_file = folder / "profile.yaml"
    if not profile_file.is_file():
        raise ConfigError(f"no {profile_file}: copy profile.example.yaml and fill it in")
    profile = CandidateProfile.model_validate(load_yaml(profile_file))
    masters = load_masters(folder / "masters")
    if not masters:
        raise ConfigError(f"no master CV in {folder / 'masters'}: add at least one <name>.md")
    return Material(profile, masters, _read(folder / "preferences.md"), _read(folder / "cover_template.md"))


def master_warnings(material: Material) -> list[str]:
    """Where the masters disagree with the profile: tailoring keeps these names, so a master that
    lacks one will fail validation every time. The user fixes the master or the profile."""
    facts = material.profile.resume_facts
    must_have = [*facts.preserved_companies, *([facts.preserved_school] if facts.preserved_school else [])]
    warnings: list[str] = []
    for slug, text in material.masters.items():
        missing = [name for name in must_have if name.lower() not in text.lower()]
        if missing:
            warnings.append(f"master '{slug}' does not mention {', '.join(repr(m) for m in missing)}")
    name = material.profile.personal.full_name
    for slug, text in material.masters.items():
        if name and name.lower() not in text.lower():
            warnings.append(f"master '{slug}' does not hold the name '{name}' from profile.yaml")
    return warnings


def candidate_context(profile: CandidateProfile) -> str:
    """ApplyPilot `_build_candidate_context`: the structured facts a posting's requirements may hinge on
    (work rights, location, availability), which a CV alone does not carry."""
    lines = []
    if profile.personal.location:
        lines.append(f"location: {profile.personal.location}")
    for section in (profile.work_authorization, profile.availability):
        lines += [f"{key.replace('_', ' ')}: {value}" for key, value in section.items() if value]
    if profile.education_level:
        lines.append(f"education level: {profile.education_level}")
    return "\n".join(lines)
