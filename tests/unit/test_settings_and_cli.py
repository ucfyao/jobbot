from __future__ import annotations

from pathlib import Path

import pytest
import yaml
from typer.testing import CliRunner

from jobbot.cli import app
from jobbot.domain.models import FactBank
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


def test_example_facts_parse() -> None:
    bank = FactBank.model_validate(yaml.safe_load((REPO_CONFIG / "facts.example.yaml").read_text()))
    ids = [item.id for exp in bank.experiences for item in exp.items]
    assert "exp.acme.b1" in ids


def test_missing_settings_explains_init(tmp_path: Path) -> None:
    with pytest.raises(ConfigError, match="jobbot init"):
        load_settings(tmp_path)


def test_init_creates_config_and_database(config_dir: Path) -> None:
    result = runner.invoke(app, ["init"])
    assert result.exit_code == 0, result.output
    for name in ("settings", "facts", "answers", "employers", "sites"):
        assert (config_dir / f"{name}.yaml").exists()
    settings = load_settings(config_dir)
    assert settings.data.db.exists()

    again = runner.invoke(app, ["init"])
    assert "kept" in again.output


def test_status_on_empty_database(config_dir: Path) -> None:
    runner.invoke(app, ["init"])
    result = runner.invoke(app, ["status"])
    assert result.exit_code == 0
    assert "No applications yet" in result.output


def test_unbuilt_commands_say_so(config_dir: Path) -> None:
    result = runner.invoke(app, ["discover"])
    assert result.exit_code == 2
    assert "Not implemented yet" in result.output
