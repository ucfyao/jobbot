"""The text of a tailored CV as Markdown, for the person to edit it as they edit their own CVs.

cv.txt stays as it is (plain section names in capitals, which the form agent and the cover letter read):
this turns it into Markdown to edit, and back. What is not edited prints the same.
"""

from __future__ import annotations

import re

from jobbot.render.pdf import SECTION_TITLES, parse_entries

ENTRIES = ("EXPERIENCE", "PROJECTS")
# How people also call them, as in the CVs jobbot reads.
_ALSO = {"SKILLS": "TECHNICAL SKILLS", "WORK EXPERIENCE": "EXPERIENCE"}


class NotACv(ValueError):
    """The Markdown holds something a tailored CV has no place for."""


def to_markdown(text: str) -> str:
    header: list[str] = []
    sections: list[tuple[str, list[str]]] = []
    for line in text.strip().split("\n"):
        if line.strip() in SECTION_TITLES:
            sections.append((line.strip(), []))
        elif sections:
            sections[-1][1].append(line.rstrip())
        elif line.strip():
            header.append(line.strip())
    blocks = [f"# {header[0]}", "\n".join(header[1:])] if header else []
    for name, lines in sections:
        blocks.append(f"## {SECTION_TITLES[name]}")
        body = "\n".join(lines).strip("\n")
        if name in ENTRIES:
            for entry in parse_entries(body):
                under = [entry["subtitle"]] if entry["subtitle"] else []
                under += [f"- {bullet}" for bullet in entry["bullets"]]
                blocks.append("\n".join([f"### {entry['title']}", *under]))
        else:
            blocks.append(body)
    return "\n\n".join(block for block in blocks if block)


def from_markdown(markdown: str) -> str:
    """Raises NotACv for a section the CV cannot have, or has twice: it would be left out of the PDF."""
    lines: list[str] = []
    seen: list[str] = []
    for raw in markdown.strip().split("\n"):
        line = re.sub(r"\*\*(\S(?:.*?\S)?)\*\*", r"\1", raw.rstrip())  # the PDF has a style of its own
        mark, _, rest = line.strip().partition(" ")
        rest = rest.strip()
        if mark == "##" and rest:
            name = _ALSO.get(rest.upper(), rest.upper())
            if name not in SECTION_TITLES:
                known = ", ".join(SECTION_TITLES.values())
                raise NotACv(f"“{rest}” is not a section of this CV. Its sections are {known}.")
            if name in seen:
                raise NotACv(f"The section “{rest}” is there twice.")
            seen.append(name)
            lines += ["", name]
        elif mark == "#" and rest:
            lines.append(rest)
        elif mark == "###" and rest:
            lines += [*([""] if lines and lines[-1] not in seen else []), rest]
        elif line.strip() or (seen and lines[-1] != seen[-1] and seen[-1] not in ENTRIES):
            # No empty line in the header or under a title, nor in an entry, which it would end.
            lines.append(line)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()
