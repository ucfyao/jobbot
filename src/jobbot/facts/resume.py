"""A tailored CV as the model returns it, and the text the code assembles from it.

The model never writes the header: the name and contact line come from profile.yaml. Section names are
the plain ones an ATS parses (SUMMARY, TECHNICAL SKILLS, EXPERIENCE, PROJECTS, EDUCATION).
"""

from __future__ import annotations

from pydantic import BaseModel, Field

from jobbot.domain.models import CandidateProfile
from jobbot.facts.validate import sanitize_text


class SkillRow(BaseModel):
    category: str
    items: str


class Entry(BaseModel):
    header: str = Field(description="'Title at Company' for a job, 'Name - what it is' for a project")
    subtitle: str = Field(default="", description="'Tech | Dates'")
    bullets: list[str]


class TailoredResume(BaseModel):
    title: str
    summary: str
    skills: list[SkillRow]
    experience: list[Entry]
    projects: list[Entry]
    education: str
    # Only when the job values them; each line copied from the master (checked by the validator).
    certifications: list[str] = Field(default_factory=list)
    publications: list[str] = Field(default_factory=list)


def contact_line(profile: CandidateProfile) -> str:
    personal = profile.personal
    parts = [
        personal.email,
        personal.phone_display,
        personal.github_url,
        personal.linkedin_url,
        personal.website_url,
    ]
    return " | ".join(part for part in parts if part)


def assemble_resume_text(data: TailoredResume, profile: CandidateProfile, job_title: str = "") -> str:
    """Header from the profile, every field sanitized. The title line is the model's, or the job's: it is
    never left out, since parse_resume reads the header by position."""
    lines = [profile.personal.full_name, sanitize_text(data.title or job_title)]
    if profile.personal.location:
        lines.append(profile.personal.location)
    if contact := contact_line(profile):
        lines.append(contact)
    lines += ["", "SUMMARY", sanitize_text(data.summary), "", "TECHNICAL SKILLS"]
    lines += [f"{sanitize_text(row.category)}: {sanitize_text(row.items)}" for row in data.skills]
    for section, entries in (("EXPERIENCE", data.experience), ("PROJECTS", data.projects)):
        lines += ["", section]
        for entry in entries:
            lines.append(sanitize_text(entry.header))
            if entry.subtitle:
                lines.append(sanitize_text(entry.subtitle))
            lines += [f"- {sanitize_text(bullet)}" for bullet in entry.bullets]
            lines.append("")
        if lines[-1] == "":
            lines.pop()
    for section, items in (("CERTIFICATIONS", data.certifications), ("PUBLICATIONS", data.publications)):
        if items:
            lines += ["", section, *(f"- {sanitize_text(item)}" for item in items)]
    lines += ["", "EDUCATION", sanitize_text(data.education)]
    return "\n".join(lines)
