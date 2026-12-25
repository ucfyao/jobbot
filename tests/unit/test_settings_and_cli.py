from __future__ import annotations

from importlib import resources
from pathlib import Path

import pytest
import yaml
from typer.testing import CliRunner

from jobbot.cli import TEMPLATES, app
from jobbot.domain.models import CandidateProfile
from jobbot.facts.profile import load_material
from jobbot.settings import ConfigError, Settings, load_settings

runner = CliRunner()
REPO_CONFIG = Path(__file__).resolve().parents[2] / "config"


def _template(name: str) -> str:
    return resources.files("jobbot.facts").joinpath("templates", name).read_text(encoding="utf-8")


def test_the_settings_template_parses_with_the_defaults() -> None:
    settings = Settings.model_validate(yaml.safe_load(_template("settings.yaml")))
    assert settings.gate.match_threshold == 70
    assert settings.providers.default == "claude"
    assert settings.submit.auto_submit is False


def test_the_settings_template_caps_every_stage_with_a_default_cap() -> None:
    # A daily_calls written in settings replaces the defaults: a stage left out has no cap at all.
    data = yaml.safe_load(_template("settings.yaml"))
    assert set(Settings().quota.daily_calls) <= set(data["quota"]["daily_calls"])


def test_the_templates_hold_no_real_persons_details() -> None:
    texts = [_template(name) for name in TEMPLATES]
    words = ("Sydney", "NSW", "Australia", "+61", "Supabase", "140000", "permanent resident", "Alex Example")
    found = [word for word in words if any(word in t for t in texts)]
    assert found == []


def test_the_repo_ships_no_example_config() -> None:
    # Templates are the only starting point: an example someone copies brings another person's details.
    assert not list(REPO_CONFIG.glob("*.example.*"))
    assert not (REPO_CONFIG / "masters.example").exists()


def test_a_missing_profile_points_to_init(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="jobbot init"):
        load_material(tmp_path)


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
