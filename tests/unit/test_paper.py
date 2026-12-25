from __future__ import annotations

import pytest

from jobbot.render.pdf import build_cover_html, build_resume_html, parse_resume
from jobbot.settings import Settings


@pytest.mark.parametrize(
    ("country", "paper", "expected"),
    [
        ("United States", "auto", "Letter"),
        ("Canada", "auto", "Letter"),
        ("Australia", "auto", "A4"),
        ("", "auto", "A4"),
        ("United States", "A4", "A4"),
        ("Germany", "Letter", "Letter"),
    ],
)
def test_the_paper_follows_the_country_unless_chosen(country: str, paper: str, expected: str) -> None:
    settings = Settings.model_validate({"search": {"where": {"country": country}}, "draft": {"paper": paper}})
    assert settings.paper == expected


def test_both_documents_are_printed_on_the_paper_given() -> None:
    cv = parse_resume("Mei Chen\nNurse\n\nSUMMARY\nCare.\n\nEDUCATION\nBN")
    assert "size: Letter;" in build_resume_html(cv, "Letter")
    assert "size: A4;" in build_resume_html(cv)
    assert "size: Letter;" in build_cover_html("Dear team,\n\nHello.", "Letter")
