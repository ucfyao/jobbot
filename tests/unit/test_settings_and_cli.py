from __future__ import annotations

from importlib import resources
from pathlib import Path
from typing import get_args

import pytest
import yaml
from typer.testing import CliRunner

from jobbot.cli import TEMPLATES, app
from jobbot.domain.models import CandidateProfile
from jobbot.facts.profile import load_material
from jobbot.settings import CallName, ConfigError, Settings, load_settings

runner = CliRunner()
REPO_CONFIG = Path(__file__).resolve().parents[2] / "config"


def _template(name: str) -> str:
    return resources.files("jobbot.facts").joinpath("templates", name).read_text(encoding="utf-8")


def test_the_settings_template_parses_with_the_defaults() -> None:
    settings = Settings.model_validate(yaml.safe_load(_template("settings.yaml")))
    assert settings.gate.match_threshold == 70
    assert settings.models["default"].model_dump(exclude_none=True) == {
        "provider": "claude",
        "model": "sonnet",
    }
    assert settings.submit.auto_submit is False


def test_a_call_the_file_leaves_out_is_as_shipped() -> None:
    template = Settings.model_validate(yaml.safe_load(_template("settings.yaml")))
    assert template.models == Settings().models
    models = {
        "score_jobs": {"model": "opus"},
        "tailor_cvs": {"calls_a_day": 0},
        "default": {"model": "haiku"},
    }
    settings = Settings.model_validate({"models": models})
    assert settings.models["score_jobs"].model == "opus" and settings.daily_calls["score_jobs"] == 200
    assert (
        settings.daily_calls["tailor_cvs"] == 0 and settings.models["tailor_cvs"].model is None
    )  # as default
    assert settings.models["default"].provider == "claude" and settings.models["default"].model == "haiku"
    assert settings.daily_calls["read_replies"] == 100
    assert "read_your_cv" not in settings.daily_calls  # started by hand: no cap


def test_every_call_is_in_the_file_jobbot_init_writes() -> None:
    shipped = yaml.safe_load(_template("settings.yaml"))["models"]
    assert set(shipped) == {"default", *get_args(CallName)} - {"read_your_cv"}
    assert all("calls_a_day" in row for name, row in shipped.items() if name != "default")


@pytest.mark.parametrize(
    "text",
    [
        "search:\n  county: Kent\n",
        "models:\n  scoring: {}\n",
        "models:\n  default: {calls_a_day: 5}\n",
        "search:\n  queries: [{keywords: a, town: b}]\n",
    ],
)
def test_a_name_jobbot_does_not_know_is_an_error(empty_config_dir: Path, text: str) -> None:
    (empty_config_dir / "settings.yaml").write_text(text)
    with pytest.raises(ConfigError):
        load_settings(empty_config_dir)
    result = runner.invoke(app, ["status"])
    assert result.exit_code == 1 and "settings.yaml" in result.output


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
        "preferences.md",
    ):
        assert (empty_config_dir / name).is_file(), name
    # Nothing that stands for a person: no master CV, no cover letter style, no answers, no searches.
    assert not (empty_config_dir / "masters").exists()
    assert not (empty_config_dir / "cover_template.md").exists()
    profile = CandidateProfile.model_validate(yaml.safe_load((empty_config_dir / "profile.yaml").read_text()))
    assert not any(profile.model_dump().values())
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

    from jobbot.settings import ModelSettings

    with pytest.raises(ValidationError, match="greater than or equal to 0"):
        ModelSettings(calls_a_day=-1)
    # An empty name loads: the file is filled in step by step, and readiness says what is still missing.
    assert CandidateProfile.model_validate({"first_name": "  "}).full_name == ""
    assert CandidateProfile().full_name == ""
