from __future__ import annotations

from pathlib import Path

import pytest
from typer.testing import CliRunner

from jobbot.cli import app

runner = CliRunner()


def test_a_fresh_init_fails_the_check_and_lists_what_to_fill(empty_config_dir: Path) -> None:
    assert runner.invoke(app, ["init"]).exit_code == 0
    result = runner.invoke(app, ["config", "check"])
    assert result.exit_code == 1
    assert "○ profile.personal.first_name / last_name" in result.output
    assert "○ search.queries" in result.output
    assert "config ok" not in result.output


def test_the_check_passes_once_everything_is_filled(config_dir: Path) -> None:
    result = runner.invoke(app, ["config", "check"])
    assert result.exit_code == 0, result.output
    assert "config ok" in result.output


@pytest.mark.parametrize(
    "command", [["run"], ["run", "score"], ["discover"], ["score"], ["draft"], ["cover"], ["apply"]]
)
def test_no_stage_starts_before_the_facts_it_needs_are_in(empty_config_dir: Path, command: list[str]) -> None:
    assert runner.invoke(app, ["init"]).exit_code == 0
    result = runner.invoke(app, command)
    assert result.exit_code == 1, result.output
    assert "○ " in result.output


def test_a_run_that_cannot_start_says_why_in_the_brief(empty_config_dir: Path, tmp_path: Path) -> None:
    assert runner.invoke(app, ["init"]).exit_code == 0
    assert runner.invoke(app, ["run"]).exit_code == 1
    brief = (tmp_path / "data" / "brief.md").read_text()
    assert "run not started" in brief
    assert "Fill these in first" in brief and "profile.personal.first_name / last_name" in brief


def test_stages_that_need_no_facts_still_run_on_a_fresh_init(empty_config_dir: Path) -> None:
    assert runner.invoke(app, ["init"]).exit_code == 0
    result = runner.invoke(app, ["run", "track"])
    assert result.exit_code == 0, result.output
