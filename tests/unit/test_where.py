from __future__ import annotations

from jobbot.settings import Search, SearchSettings
from jobbot.sources.common import location_ok
from jobbot.sources.jobspy import indeed_country


def settings(**search: object) -> SearchSettings:
    return SearchSettings.model_validate(search)


def test_every_search_is_made_where_the_person_looks_for_work() -> None:
    search = settings(
        where={"country": "United Kingdom", "region": "England", "city": "Leeds"},
        queries=[
            {"keywords": "Nurse"},
            {"keywords": "Midwife", "where": {"city": "York"}},
            {"keywords": "Off", "enabled": False},
        ],
    )
    assert search.searches() == [
        Search("Nurse", "Leeds, England, United Kingdom", "United Kingdom"),
        Search("Midwife", "York, England, United Kingdom", "United Kingdom"),
    ]


def test_an_empty_part_is_left_out() -> None:
    search = settings(where={"country": "United States"}, queries=[{"keywords": "Teacher"}])
    assert search.searches()[0].location == "United States"


def test_the_location_filter_takes_each_part_unless_set_by_hand() -> None:
    search = settings(
        where={"country": "Australia", "region": "New South Wales", "city": "Sydney"},
        queries=[{"keywords": "Engineer"}, {"keywords": "Developer", "where": {"city": "Newcastle"}}],
    )
    derived = search.location_filter()
    assert derived.accept_patterns == ["Sydney", "New South Wales", "Australia", "Newcastle"]
    assert location_ok("Parramatta, New South Wales", derived) and location_ok("Remote", derived)
    assert not location_ok("London, UK", derived)
    by_hand = settings(where={"country": "Australia"}, location={"accept_patterns": ["Brisbane"]})
    assert by_hand.location_filter().accept_patterns == ["Brisbane"]
    assert SearchSettings().location_filter().accept_patterns == []  # no searches: every place passes


def test_indeed_knows_country_names_and_their_common_aliases() -> None:
    assert indeed_country("United Kingdom") == "uk"
    assert indeed_country("United States") == "usa"
    assert indeed_country("Germany") == "germany"
    assert indeed_country("Narnia") is None and indeed_country("") is None
