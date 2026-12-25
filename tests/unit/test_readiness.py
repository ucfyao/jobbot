from __future__ import annotations

import shutil
from collections.abc import Callable
from pathlib import Path

import pytest
import yaml

from jobbot.facts.readiness import CHECKED_STAGES, blockers, has_text, missing
from jobbot.server.config import ConfigDir, Review
from jobbot.settings import load_settings


def found(folder: Path, stages: tuple[str, ...] = CHECKED_STAGES) -> list[tuple[str, str]]:
    return [(item.key, item.stage) for item in missing(stages, folder)]


def edit_profile(folder: Path, change: Callable[[dict], None]) -> None:
    path = folder / "profile.yaml"
    data = yaml.safe_load(path.read_text())
    change(data)
    path.write_text(yaml.safe_dump(data))


def test_a_filled_config_misses_nothing(config_dir: Path) -> None:
    assert missing(CHECKED_STAGES, config_dir) == []
    assert not blockers(CHECKED_STAGES, config_dir)


def test_an_empty_folder_misses_each_fact_once_under_the_first_stage_that_needs_it(
    empty_config_dir: Path,
) -> None:
    assert found(empty_config_dir) == [
        ("searches", "find_jobs"),
        ("country", "find_jobs"),
        ("name", "score_jobs"),
        ("masters", "score_jobs"),
        ("preferences", "score_jobs"),
        ("email", "tailor_cvs"),
        ("phone", "apply_to_jobs"),
    ]


def test_stages_that_use_no_personal_facts_need_nothing(empty_config_dir: Path) -> None:
    assert missing(["read_postings", "approve_cvs", "check_replies"], empty_config_dir) == []


@pytest.mark.parametrize(
    ("change", "expected"),
    [
        (lambda d: d.update(last_name=""), [("name", "score_jobs")]),
        (lambda d: d.update(email=" "), [("email", "tailor_cvs")]),
        (lambda d: d.update(phone=""), [("phone", "apply_to_jobs")]),
        (lambda d: d.update(phone_country_code=""), [("phone", "apply_to_jobs")]),
        (lambda d: d.update(city="", region="", country=""), []),
        (lambda d: d.update(work_rights="", needs_sponsorship="", notice_period=""), []),
    ],
)
def test_each_profile_fact_is_asked_for_by_the_stages_that_use_it(
    config_dir: Path, change: Callable[[dict], None], expected: list[tuple[str, str]]
) -> None:
    edit_profile(config_dir, change)
    assert found(config_dir) == expected


def test_masters_preferences_and_searches_are_asked_for(config_dir: Path) -> None:
    shutil.rmtree(config_dir / "masters")
    (config_dir / "preferences.md").write_text("# Job preferences\n\n<!-- what you want -->\n")
    (config_dir / "settings.yaml").write_text("search:\n  queries: []\n")
    assert found(config_dir) == [
        ("searches", "find_jobs"),
        ("country", "find_jobs"),
        ("masters", "score_jobs"),
        ("preferences", "score_jobs"),
    ]


def test_every_search_needs_a_country(config_dir: Path) -> None:
    (config_dir / "settings.yaml").write_text("search:\n  queries:\n    - keywords: Nurse\n")
    assert found(config_dir, ("find_jobs",)) == [("country", "find_jobs")]


def test_the_country_in_the_details_is_enough_to_search_in(config_dir: Path) -> None:
    (config_dir / "settings.yaml").write_text("search:\n  queries:\n    - keywords: Nurse\n")
    home = {"country": "United Kingdom", "region": "", "city": "Leeds"}
    edit_profile(config_dir, lambda d: d.update(home))
    assert found(config_dir, ("find_jobs",)) == []
    assert load_settings(config_dir).search.searches()[0].location == "Leeds, United Kingdom"
    # A city of the search's own is not mixed with the one at home; a country of its own stands alone.
    (config_dir / "settings.yaml").write_text("search: {city: York, queries: [{keywords: Nurse}]}\n")
    assert load_settings(config_dir).search.searches()[0].location == "York, United Kingdom"
    (config_dir / "settings.yaml").write_text("search: {country: Ireland, queries: [{keywords: Nurse}]}\n")
    assert load_settings(config_dir).search.searches()[0].location == "Ireland"


def test_a_search_needs_keywords(config_dir: Path) -> None:
    settings = "search:\n  country: United Kingdom\n  queries:\n    - keywords: ' '\n"
    (config_dir / "settings.yaml").write_text(settings)
    assert found(config_dir, ("find_jobs",)) == [("searches", "find_jobs")]


@pytest.mark.parametrize(
    ("text", "said"),
    [
        ("", False),
        ("# Job preferences\n\n<!-- a\nnote -->\n", False),
        ("# Job preferences\n- Backend roles\n", True),
    ],
)
def test_preferences_count_once_they_say_something(text: str, said: bool) -> None:
    assert has_text(text) is said


def test_files_that_do_not_load_come_before_missing_facts(config_dir: Path) -> None:
    (config_dir / "profile.yaml").write_text("first_name: [not, a, text]\n")
    found_now = blockers(["score_jobs"], config_dir)
    assert found_now.errors and found_now.missing == []
    assert found_now.message().startswith("Fix the config first")


def test_what_to_fill_is_named_with_where_to_fill_it(empty_config_dir: Path) -> None:
    found_now = blockers(["find_jobs"], empty_config_dir)
    assert found_now.errors == []
    assert (
        found_now.message()
        == "Fill these in first: a job title to search for; the country you look for work in"
    )
    assert found_now.lines() == [
        "search.queries: finding jobs needs something to search for — fill it in under Run → Find jobs",
        "search.country: every search is made in a country — fill it in under Run → Find jobs",
    ]


def test_a_folder_without_profile_or_masters_has_no_format_errors(empty_config_dir: Path) -> None:
    (empty_config_dir / "settings.yaml").write_text("{}\n")
    assert ConfigDir(empty_config_dir).review() == Review([], [])
