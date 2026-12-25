from __future__ import annotations

from pathlib import Path

import pytest
import yaml
from typer.testing import CliRunner

from jobbot.cli import app
from jobbot.domain.models import CandidateProfile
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
    assert profile.resume_facts.preserved_companies == ["Acme Pty Ltd"]
    assert "Python" in profile.skills_boundary["languages"]


def test_missing_settings_explains_init(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="jobbot init"):
        load_settings(tmp_path)


def test_init_creates_config_and_database(config_dir: Path) -> None:
    result = runner.invoke(app, ["init"])
    assert result.exit_code == 0, result.output
    for name in ("settings", "profile", "answers", "employers", "sites"):
        assert (config_dir / f"{name}.yaml").exists()
    assert (config_dir / "preferences.md").exists() and (config_dir / "masters" / "fullstack.md").exists()
    settings = load_settings(config_dir)
    assert settings.data.db.exists()

    again = runner.invoke(app, ["init"])
    assert "kept" in again.output


def test_status_on_empty_database(config_dir: Path) -> None:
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
    assert CandidateProfile.model_validate({"personal": {"full_name": "  "}}).personal.full_name == ""
    assert CandidateProfile().personal.full_name == ""
