from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from jobbot.facts.cv_import import Contact, contact_values, free_name, read_cv
from jobbot.llm.cache import Cache
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError
from jobbot.settings import Settings
from tests.fakes import FakeProvider

CONTACT = {
    "first_name": "Robin",
    "last_name": "Sample",
    "email": "robin@example.com",
    "phone_country_code": "+44",
    "phone": "7700 900123",
    "city": "Leeds",
    "region": "",
    "country": "United Kingdom",
    "linkedin_url": "",
    "github_url": "",
    "website_url": "",
}
REPLY = {"role": "Data Engineer", "contact": CONTACT, "markdown": "# Robin Sample\n\n## Skills\nSQL"}


def make(conn: sqlite3.Connection, tmp_path: Path, reply: object) -> tuple[LLM, FakeProvider]:
    fake = FakeProvider([reply])
    providers = {"claude": fake, "codex": fake}
    llm = LLM(Settings(), conn, providers=providers, cache=Cache(tmp_path / "cache"))  # type: ignore[arg-type]
    return llm, fake


async def test_a_pdf_goes_as_it_is_and_text_goes_marked_as_data(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    llm, fake = make(conn, tmp_path, REPLY)
    found = await read_cv(llm, pdf=b"%PDF-1")
    assert found.role == "Data Engineer" and found.markdown.startswith("# Robin Sample")
    assert fake.calls[0].extra["pdf"] == b"%PDF-1"

    llm, fake = make(conn, tmp_path, REPLY)
    await read_cv(llm, text="Robin Sample, saved $5m")
    assert "<cv>\nRobin Sample, saved $5m\n</cv>" in fake.calls[0].prompt
    assert not (tmp_path / "cache").exists() or not list((tmp_path / "cache").rglob("*.json"))


async def test_a_file_with_nothing_to_read_is_an_error(conn: sqlite3.Connection, tmp_path: Path) -> None:
    llm, _ = make(conn, tmp_path, {**REPLY, "markdown": "  "})
    with pytest.raises(ProviderError, match="no CV"):
        await read_cv(llm, pdf=b"%PDF-1")


def test_only_what_the_profile_accepts_is_kept() -> None:
    values = contact_values(
        Contact.model_validate({**CONTACT, "phone": "call me", "email": " a@example.com "})
    )
    assert "phone" not in values and "linkedin_url" not in values
    assert values["email"] == "a@example.com" and values["phone_country_code"] == "+44"


@pytest.mark.parametrize(
    ("key", "written", "address"),
    [
        ("linkedin_url", "robin-sample", "linkedin.com/in/robin-sample"),
        ("linkedin_url", "in/robin-sample/", "linkedin.com/in/robin-sample"),
        ("linkedin_url", "https://www.linkedin.com/in/robin", "https://www.linkedin.com/in/robin"),
        ("linkedin_url", "LinkedIn", None),
        ("github_url", "@robin", "github.com/robin"),
        ("github_url", "github.com/robin", "github.com/robin"),
        ("github_url", "GitHub", None),
        ("website_url", "robin.example", "robin.example"),
    ],
)
def test_a_user_name_becomes_its_address(key: str, written: str, address: str | None) -> None:
    assert contact_values(Contact.model_validate({**CONTACT, key: written})).get(key) == address


@pytest.mark.parametrize(
    ("role", "taken", "name"),
    [
        ("Data Engineer", set(), "main"),
        ("Data Engineer", {"main"}, "data-engineer"),
        ("Data Engineer", {"main", "data-engineer"}, "data-engineer-2"),
        ("数据工程师", {"main"}, "cv"),
        ("  C++ / Embedded  ", {"main"}, "c-embedded"),
    ],
)
def test_a_new_cv_gets_a_free_name(role: str, taken: set[str], name: str) -> None:
    assert free_name(role, taken) == name
