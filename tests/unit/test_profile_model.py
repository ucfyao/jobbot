from __future__ import annotations

import pytest
from pydantic import ValidationError

from jobbot.domain.models import Personal


def test_the_full_name_is_first_then_last() -> None:
    assert Personal(first_name="Mei", last_name="Chen").full_name == "Mei Chen"
    assert Personal(first_name="Mei").full_name == "Mei"
    assert Personal().full_name == ""
    assert "full_name" not in Personal(first_name="Mei").model_dump()  # never written to the file


def test_the_phone_comes_in_three_shapes() -> None:
    me = Personal(phone_country_code="+44", phone="7700 900-123")
    assert me.phone_digits == "7700900123"  # a form that asks for the country code apart
    assert me.phone_international == "+447700900123"  # one phone field, no spaces
    assert me.phone_display == "+44 7700 900-123"  # the CV header
    assert Personal(phone="0412 345 678").phone_international == "0412345678"  # no code given: as written
    assert Personal(phone_country_code="+61").phone_display == ""  # no number, nothing to show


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
        Personal(**fields)


def test_the_address_is_optional_and_empty_by_default() -> None:
    assert Personal().address.model_dump() == {
        "street": "",
        "city": "",
        "region": "",
        "postal_code": "",
        "country": "",
    }
