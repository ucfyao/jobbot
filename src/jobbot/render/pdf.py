"""PDFs for the tailored CV and the cover letter.

The CV: parse the assembled text into one-column HTML with plain section names, printed by
headless Chromium. The text stays selectable, with no tables or images, so an ATS reads it. Page size
is A4, and every value is HTML-escaped.
The cover letter: a plain business letter.
A master CV: its Markdown in the look of the tailored CV, for the person to look over.
"""

from __future__ import annotations

import re
from html import escape
from pathlib import Path

SECTION_TITLES = {
    "SUMMARY": "Summary",
    "TECHNICAL SKILLS": "Technical Skills",
    "EXPERIENCE": "Experience",
    "PROJECTS": "Projects",
    "CERTIFICATIONS": "Certifications",
    "PUBLICATIONS": "Publications",
    "EDUCATION": "Education",
}


def parse_resume(text: str) -> dict:
    """Header lines (name, title, location, contact) up to SUMMARY, then ALL-CAPS sections."""
    lines = [line.rstrip() for line in text.strip().split("\n")]
    header: list[str] = []
    body_start = 0
    for i, line in enumerate(lines):
        if line.strip().upper() == "SUMMARY" or line.strip() in SECTION_TITLES:
            body_start = i
            break
        if line.strip():
            header.append(line.strip())
    name = header[0] if header else ""
    title = header[1] if len(header) > 1 else ""
    location = contact = ""
    if len(header) > 3:
        location, contact = header[2], header[3]
    elif len(header) > 2:
        if "@" in header[2] or "|" in header[2]:
            contact = header[2]
        else:
            location = header[2]

    sections: dict[str, str] = {}
    current: str | None = None
    current_lines: list[str] = []
    for line in lines[body_start:]:
        stripped = line.strip()
        if stripped in SECTION_TITLES:
            if current:
                sections[current] = "\n".join(current_lines).strip()
            current, current_lines = stripped, []
        else:
            current_lines.append(line)
    if current:
        sections[current] = "\n".join(current_lines).strip()
    return {"name": name, "title": title, "location": location, "contact": contact, "sections": sections}


def parse_skills(text: str) -> list[tuple[str, str]]:
    rows = []
    for line in text.strip().split("\n"):
        if ":" in line:
            category, value = line.split(":", 1)
            rows.append((f"{category.strip()}:", value.strip()))
        elif line.strip():
            rows.append(("", line.strip()))
    return rows


def parse_entries(text: str) -> list[dict]:
    """Entries of a title line, an optional subtitle line, then '- ' bullets; an empty line ends one."""
    entries: list[dict] = []
    current: dict | None = None
    ended = False
    for line in text.strip().split("\n"):
        stripped = line.strip()
        if not stripped:
            ended = True
            continue
        if stripped.startswith(("- ", "• ")):
            if current:
                current["bullets"].append(stripped[2:].strip())
        elif current is None or current["bullets"] or ended:
            if current:
                entries.append(current)
            current = {"title": stripped, "subtitle": "", "bullets": []}
        elif not current["subtitle"]:
            current["subtitle"] = stripped
        else:
            current["bullets"].append(stripped)
        ended = False
    if current:
        entries.append(current)
    return entries


def _section(title: str, inner: str) -> str:
    return f'<div class="section"><div class="section-title">{title}</div>{inner}</div>'


def _entries_html(text: str) -> str:
    items = ""
    for entry in parse_entries(text):
        bullets = "".join(f"<li>{escape(b)}</li>" for b in entry["bullets"])
        subtitle = (
            f'<div class="entry-subtitle">{escape(entry["subtitle"])}</div>' if entry["subtitle"] else ""
        )
        title = f'<div class="entry-title">{escape(entry["title"])}</div>'
        items += f'<div class="entry">{title}{subtitle}<ul>{bullets}</ul></div>'
    return items


RESUME_CSS = """
@page { size: A4; margin: 0.35in 0.5in; }
* { margin: 0; padding: 0; box-sizing: border-box; }
body { font-family: 'Calibri', 'Segoe UI', Arial, sans-serif; font-size: 10pt; line-height: 1.35;
  color: #1a1a1a; }
.header { text-align: center; margin-bottom: 4px; padding-bottom: 4px; border-bottom: 1.5px solid #2a7ab5; }
.name { font-size: 18pt; font-weight: 700; color: #1a3a5c; letter-spacing: 0.5px; }
.title { font-size: 10.5pt; color: #3a6b8c; margin: 1px 0; }
.location { font-size: 9pt; color: #555; }
.contact { font-size: 9pt; color: #444; margin-top: 1px; }
.section { margin-top: 5px; }
.section-title { font-size: 10pt; font-weight: 700; color: #1a3a5c; text-transform: uppercase;
  letter-spacing: 0.8px; border-bottom: 1.5px solid #2a7ab5; padding-bottom: 1px; margin-bottom: 3px; }
.summary { font-size: 9.5pt; color: #333; line-height: 1.4; }
.skill-row { font-size: 9.5pt; line-height: 1.35; }
.skill-cat { font-weight: 600; color: #1a3a5c; }
.entry { margin-bottom: 4px; break-inside: avoid; }
.entry-title { font-weight: 600; font-size: 10pt; color: #1a3a5c; }
.entry-subtitle { font-size: 9pt; color: #4a7a9b; font-style: italic; margin-bottom: 1px; }
ul { margin-left: 14px; padding: 0; }
li { font-size: 9.5pt; margin-bottom: 1px; line-height: 1.35; }
.edu { font-size: 10pt; }
"""


def build_resume_html(resume: dict, paper: str = "A4") -> str:
    sections = resume["sections"]
    parts = []
    if "SUMMARY" in sections:
        parts.append(_section("Summary", f'<div class="summary">{escape(sections["SUMMARY"])}</div>'))
    if "TECHNICAL SKILLS" in sections:
        rows = "".join(
            f'<div class="skill-row"><span class="skill-cat">{escape(cat)}</span> {escape(val)}</div>'
            for cat, val in parse_skills(sections["TECHNICAL SKILLS"])
        )
        parts.append(_section("Technical Skills", rows))
    for key in ("EXPERIENCE", "PROJECTS"):
        if sections.get(key):
            parts.append(_section(SECTION_TITLES[key], _entries_html(sections[key])))
    for key in ("CERTIFICATIONS", "PUBLICATIONS"):
        if sections.get(key):
            items = "".join(
                f"<li>{escape(line.strip().removeprefix('- '))}</li>"
                for line in sections[key].splitlines()
                if line.strip()
            )
            parts.append(_section(SECTION_TITLES[key], f"<ul>{items}</ul>"))
    if "EDUCATION" in sections:
        parts.append(_section("Education", f'<div class="edu">{escape(sections["EDUCATION"])}</div>'))
    contact = (
        " &nbsp;|&nbsp; ".join(escape(p.strip()) for p in resume["contact"].split("|"))
        if resume["contact"]
        else ""
    )
    location = f'<div class="location">{escape(resume["location"])}</div>' if resume["location"] else ""
    css = RESUME_CSS.replace("size: A4;", f"size: {paper};", 1)
    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>{css}</style></head>
<body>
<div class="header">
<div class="name">{escape(resume["name"])}</div>
<div class="title">{escape(resume["title"])}</div>
{location}
<div class="contact">{contact}</div>
</div>
{"".join(parts)}
</body></html>"""


def build_cover_html(letter: str, paper: str = "A4") -> str:
    blocks = "\n".join(f"<p>{escape(block).replace(chr(10), '<br>')}</p>" for block in letter.split("\n\n"))
    return f"""<!doctype html><meta charset="utf-8"><style>
@page {{ size: {paper}; margin: 25mm 24mm; }}
body {{ margin: 0; color: #111; font: 10.5pt/1.45 Arial, sans-serif; }}
p {{ margin: 0 0 5.5mm; }}
</style>{blocks}"""


# The look of a tailored CV, for the Markdown of a master.
MASTER_CSS = (
    RESUME_CSS
    + """
h1 { font-size: 18pt; font-weight: 700; color: #1a3a5c; letter-spacing: 0.5px; }
.header p { font-size: 9pt; color: #444; }
h2 { font-size: 10pt; font-weight: 700; color: #1a3a5c; text-transform: uppercase; letter-spacing: 0.8px;
  border-bottom: 1.5px solid #2a7ab5; padding-bottom: 1px; margin: 5px 0 3px; }
h3, h4 { font-size: 10pt; font-weight: 600; color: #1a3a5c; margin-top: 4px; }
h1, h2, h3, h4 { break-after: avoid; }
p, li { font-size: 9.5pt; overflow-wrap: anywhere; }
strong { font-weight: 600; color: #1a3a5c; }
ol { margin-left: 14px; padding: 0; }
table { border-collapse: collapse; margin: 4px 0; }
th, td { border: 1px solid #ccc; padding: 2px 6px; text-align: left; vertical-align: top; font-size: 9.5pt; }
"""
)


def _skills_marked(markdown: str) -> str:
    """The name of each group of skills in bold, as a tailored CV has it."""
    lines, in_skills = [], False
    for line in markdown.split("\n"):
        if line.startswith("#"):
            in_skills = line.startswith("## ") and "skill" in line.lower()
        elif in_skills and (group := re.fullmatch(r"((?:[-*] )?)([^:*|`]{1,60}:)( .+)", line)):
            line = f"{group[1]}**{group[2]}**{group[3]}"
        lines.append(line)
    return "\n".join(lines)


def build_master_html(text: str, title: str, paper: str = "A4", location: str = "", contact: str = "") -> str:
    """The Markdown of a master CV as a page, with the contact details of the profile under the name unless
    the CV gives its own. HTML in it is shown as text, and no image is loaded."""
    from markdown_it import MarkdownIt

    without_notes = re.sub(r"<!--.*?-->", "", text, flags=re.DOTALL).strip()
    reader = MarkdownIt("commonmark", {"html": False, "breaks": True}).enable("table").disable("image")
    top, start, sections = without_notes.partition("\n## ")
    header = reader.render(top)
    if top.startswith("# "):
        if "@" not in top:
            header += "".join(
                f'<div class="{name}">{escape(line)}</div>'
                for name, line in (("location", location), ("contact", contact))
                if line
            )
        header = f'<div class="header">{header}</div>'
    css = MASTER_CSS.replace("size: A4;", f"size: {paper};", 1)
    return (
        f'<!doctype html><meta charset="utf-8"><title>{escape(title)}</title><style>{css}</style>'
        f"{header}{reader.render(_skills_marked((start + sections).strip()))}"
    )


async def render_pdf(html: str, out: Path) -> Path:
    """Headless Chromium prints the HTML to `out`."""
    from playwright.async_api import async_playwright

    out.parent.mkdir(parents=True, exist_ok=True)
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        try:
            page = await browser.new_page()
            await page.set_content(html, wait_until="load")
            await page.pdf(path=str(out), prefer_css_page_size=True, print_background=True)
        finally:
            await browser.close()
    return out
