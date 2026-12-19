from __future__ import annotations

from jobbot.domain.fingerprint import fingerprint, normalize_company, normalize_location, normalize_title


def test_company_suffixes_dropped() -> None:
    assert normalize_company("Acme Pty Ltd") == "acme"
    assert normalize_company("ACME Group Holdings Limited") == "acme"
    assert normalize_company("Relevance AI") == "relevance ai"


def test_title_drops_brackets_and_tails() -> None:
    assert normalize_title("Senior Software Engineer (Hybrid)") == "senior software engineer"
    assert normalize_title("Senior Software Engineer - Sydney") == "senior software engineer"
    assert normalize_title("Software Engineer | Payments") == "software engineer"


def test_seniority_kept_apart() -> None:
    assert fingerprint("Acme", "Senior Engineer") != fingerprint("Acme", "Engineer")


def test_location_city_only() -> None:
    assert normalize_location("Sydney, New South Wales, Australia") == "sydney"
    assert normalize_location("Sydney NSW") == "sydney"
    assert normalize_location("Greater Sydney Area") == "sydney"
    assert normalize_location("Australia") == "australia"
    assert normalize_location("") == ""


def test_same_job_across_platforms() -> None:
    linkedin = fingerprint("Acme Pty Ltd", "Senior Software Engineer (Hybrid)", "Sydney, NSW, Australia")
    seek = fingerprint("ACME", "Senior Software Engineer", "Sydney NSW")
    assert linkedin == seek
    assert linkedin == fingerprint("acme", "Senior Software Engineer - Sydney", "Sydney")
