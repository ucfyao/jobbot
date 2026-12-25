from __future__ import annotations

import pytest
from pydantic import ValidationError

from jobbot.domain.models import CandidateProfile


def test_the_full_name_is_first_then_last() -> None:
    assert CandidateProfile(first_name="Mei", last_name="Chen").full_name == "Mei Chen"
    assert CandidateProfile(first_name="Mei").full_name == "Mei"
    assert CandidateProfile().full_name == ""
    assert "full_name" not in CandidateProfile(first_name="Mei").model_dump()  # never written to the file


def test_the_phone_comes_in_three_shapes() -> None:
    me = CandidateProfile(phone_country_code="+44", phone="7700 900-123")
    assert me.phone_digits == "7700900123"  # a form that asks for the country code apart
    assert me.phone_international == "+447700900123"  # one phone field, no spaces
    assert me.phone_display == "+44 7700 900-123"  # the CV header
    assert (
        CandidateProfile(phone="0412 345 678").phone_international == "0412345678"
    )  # no code given: as written
    assert CandidateProfile(phone_country_code="+61").phone_display == ""  # no number, nothing to show


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"phone": "+61 412 345 678"}, "phone_country_code"),
        ({"phone": "call me"}, "digits"),
        ({"phone_country_code": "61"}, "phone_country_code"),
        ({"phone_country_code": "+12345"}, "phone_country_code"),
    ],
)
def test_a_phone_in_the_wrong_shape_is_refused(fields: dict[str, str], message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        CandidateProfile.model_validate(fields)


def test_the_form_agent_gets_each_name_part_and_only_the_address_given() -> None:
    from jobbot.facts.profile import contact_facts

    me = CandidateProfile.model_validate(
        {
            "first_name": "Mei",
            "last_name": "Chen",
            "phone_country_code": "+44",
            "phone": "7700 900123",
        }
    )
    facts = contact_facts(me)
    assert "first name: Mei" in facts and "last name: Chen" in facts and "full name: Mei Chen" in facts
    assert "phone, international (one field): +447700900123" in facts
    assert "address" not in facts  # empty: those fields go to the person, never the search country
    me.city = "Leeds"
    assert "address city: Leeds" in contact_facts(me)


def test_where_the_person_lives_is_put_together_from_its_parts() -> None:
    me = CandidateProfile(city="Leeds", region="England", country="United Kingdom")
    assert me.location == "Leeds, England, United Kingdom"
    assert CandidateProfile(city="Leeds", country=" ").location == "Leeds"
    assert CandidateProfile().location == ""
    assert "location" not in me.model_dump()  # never written to the file
