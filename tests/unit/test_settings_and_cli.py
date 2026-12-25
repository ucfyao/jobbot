from __future__ import annotations

import shutil
from pathlib import Path

import pytest
import yaml
from typer.testing import CliRunner

from jobbot.cli import app
from jobbot.domain.models import CandidateProfile
from jobbot.facts.profile import load_material, master_warnings
from jobbot.settings import ConfigError, Settings, load_settings

runner = CliRunner()
REPO_CONFIG = Path(__file__).resolve().parents[2] / "config"


@pytest.mark.parametrize("name", ["settings"])
def test_example_settings_parse(name: str) -> None:
    data = yaml.safe_load((REPO_CONFIG / f"{name}.example.yaml").read_text())
    settings = Settings.model_validate(data)
    assert settings.gate.match_threshold == 70
    assert settings.providers.default == "claude"
    assert settings.submit.auto_submit is False


def test_example_caps_every_stage_with_a_default_cap() -> None:
    # A daily_calls written in settings replaces the defaults: a stage left out has no cap at all.
    data = yaml.safe_load((REPO_CONFIG / "settings.example.yaml").read_text())
    assert set(Settings().quota.daily_calls) <= set(data["quota"]["daily_calls"])


def test_example_profile_parses() -> None:
    profile = CandidateProfile.model_validate(
        yaml.safe_load((REPO_CONFIG / "profile.example.yaml").read_text())
    )
    assert profile.personal.full_name == "Sam Taylor"
    assert profile.personal.phone_international == "+447700900123"
    assert profile.resume_facts.preserved_companies == ["Northwind Retail Ltd"]


def test_the_examples_hold_no_real_persons_details() -> None:
    texts = [p.read_text() for p in REPO_CONFIG.glob("*.example.*")]
    texts += [p.read_text() for p in (REPO_CONFIG / "masters.example").glob("*.md")]
    words = ("Sydney", "NSW", "Australia", "+61", "Supabase", "140000", "permanent resident", "Alex Example")
    found = [word for word in words if any(word in t for t in texts)]
    assert found == []


def test_the_example_master_agrees_with_the_example_profile(tmp_path: Path) -> None:
    (tmp_path / "masters").mkdir()
    shutil.copy(REPO_CONFIG / "profile.example.yaml", tmp_path / "profile.yaml")
    shutil.copy(REPO_CONFIG / "masters.example" / "main.md", tmp_path / "masters" / "main.md")
    assert master_warnings(load_material(tmp_path)) == []


def test_missing_settings_explains_init(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="jobbot init"):
        load_settings(tmp_path)


def test_init_writes_empty_files_for_the_person_to_fill(empty_config_dir: Path) -> None:
    from jobbot.apply.answers import AnswerBook
    from jobbot.server.config import ConfigDir

    result = runner.invoke(app, ["init"])
    assert result.exit_code == 0, result.output
    for name in (
        "settings.yaml",
        "profile.yaml",
        "answers.yaml",
        "employers.yaml",
        "sites.yaml",
        "preferences.md",
    ):
        assert (empty_config_dir / name).is_file(), name
    # Nothing that stands for a person: no master CV, no cover letter style, no answers, no searches.
    assert not (empty_config_dir / "masters").exists()
    assert not (empty_config_dir / "cover_template.md").exists()
    profile = CandidateProfile.model_validate(yaml.safe_load((empty_config_dir / "profile.yaml").read_text()))
    personal = profile.personal.model_dump()
    assert personal.pop("address") == {
        key: "" for key in ("street", "city", "region", "postal_code", "country")
    }
    assert personal == {key: "" for key in personal}
    assert not any(profile.work_authorization.values()) and not any(profile.skills_boundary.values())
    assert AnswerBook.load(empty_config_dir / "answers.yaml").rules == []
    settings = load_settings(empty_config_dir)
    assert settings.search.queries == [] and settings.search.exclude_titles == []
    assert ConfigDir(empty_config_dir).review().errors == []  # every file loads, empty as it is
    assert settings.data.db.exists()
    assert "Next:" in result.output

    again = runner.invoke(app, ["init"])
    assert "kept" in again.output


def test_status_on_empty_database(empty_config_dir: Path) -> None:
    runner.invoke(app, ["init"])
    result = runner.invoke(app, ["status"])
    assert result.exit_code == 0
    assert "No applications yet" in result.output


def test_a_negative_daily_cap_is_refused_and_an_empty_name_loads() -> None:
    from pydantic import ValidationError

    from jobbot.settings import QuotaSettings

    with pytest.raises(ValidationError, match="greater than or equal to 0"):
        QuotaSettings(daily_calls={"score": -1})
    assert QuotaSettings(daily_calls={"score": 0}).daily_calls["score"] == 0  # 0 turns a stage off
    # An empty name loads: the file is filled in step by step, and readiness says what is still missing.
    assert CandidateProfile.model_validate({"personal": {"first_name": "  "}}).personal.full_name == ""
    assert CandidateProfile().personal.full_name == ""
