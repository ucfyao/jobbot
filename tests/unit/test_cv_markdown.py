from __future__ import annotations

import pytest

from jobbot.render.cv_markdown import NotACv, from_markdown, to_markdown
from jobbot.render.pdf import build_resume_html, parse_resume

FULL = """Alex Example
Backend Engineer
Sydney, NSW
alex@example.com | +61 400 000 000

SUMMARY
R&D engineer, C# and snake_case.

TECHNICAL SKILLS
Languages: Python, C#
Tools: Docker

EXPERIENCE
Engineer at Acme Pty Ltd
Python | 2022 - now
- Built billing
- Cut *cost* by 10%

WEB DEVELOPER at Beta
- Shipped it

PROJECTS
Thing - what it is
Go | 2020

Other - no bullets

CERTIFICATIONS
- AWS Certified

EDUCATION
BSc, UNSW
MSc, UNSW"""


def printed(text: str) -> str:
    return build_resume_html(parse_resume(text))


@pytest.mark.parametrize(
    "text",
    [
        FULL,
        FULL.replace("Sydney, NSW\n", ""),
        FULL.replace("Backend Engineer\nSydney, NSW\nalex@example.com | +61 400 000 000\n", ""),
        "Alex\n\nSUMMARY\nx",
        FULL.replace("- Built billing\n", "- Built billing\n\n"),
    ],
)
def test_opening_and_saving_changes_nothing_in_the_pdf(text: str) -> None:
    back = from_markdown(to_markdown(text))
    assert printed(back) == printed(text)
    assert from_markdown(to_markdown(back)) == back


def test_the_text_a_draft_writes_comes_back_as_it_was() -> None:
    assert from_markdown(to_markdown(FULL)) == FULL


def test_it_reads_as_markdown() -> None:
    shown = to_markdown(FULL)
    assert shown.startswith("# Alex Example\n\nBackend Engineer\nSydney, NSW\nalex@example.com")
    assert "## Technical Skills\n\nLanguages: Python, C#\nTools: Docker" in shown
    assert "### Engineer at Acme Pty Ltd\nPython | 2022 - now\n- Built billing" in shown


def test_what_is_typed_by_hand_is_kept() -> None:
    text = from_markdown(
        "# Alex\n\nEngineer\n\n## Skills\n\n**Tools:** Docker\nCooking\n\n## Work Experience\n\n"
        "### One\n\n2020\n\n- a\n\n### Two\n\n### Three\n- c\n\n## Certifications\nAWS"
    )
    html = printed(text)
    assert '<span class="skill-cat">Tools:</span> Docker' in html
    assert "Cooking" in html and "<li>AWS</li>" in html
    assert [html.count(f'entry-title">{name}<') for name in ("One", "Two", "Three")] == [1, 1, 1]
    assert 'entry-subtitle">2020<' in html and "*" not in html.split("<body>")[1]


@pytest.mark.parametrize("markdown", ["# A\n\n## Awards\nx", "# A\n\n## Summary\nx\n\n## Summary\ny"])
def test_a_section_that_would_be_left_out_is_refused(markdown: str) -> None:
    with pytest.raises(NotACv):
        from_markdown(markdown)
