"""Every setting is explained once in the code, and the files `jobbot init` writes say the same."""

from __future__ import annotations

import re
from importlib import resources

import pytest
from pydantic import BaseModel

from jobbot.domain.models import CandidateProfile
from jobbot.server.config import AnswersFile, explanations
from jobbot.settings import Settings, help_of

FILES: dict[str, type[BaseModel]] = {
    "settings": Settings,
    "profile": CandidateProfile,
    "answers": AnswersFile,
}


def _comments(name: str) -> str:
    """The comments of a template as one line of words."""
    text = resources.files("jobbot.facts").joinpath("templates", f"{name}.yaml").read_text(encoding="utf-8")
    return " ".join(" ".join(re.findall(r"#(.*)", text)).split())


def _settings_of(model: type[BaseModel], prefix: str = "") -> list[str]:
    """The path of every single setting, down to the ones inside lists."""
    from typing import get_args

    paths = []
    for name, info in model.model_fields.items():
        inside = [
            part
            for part in (info.annotation, *get_args(info.annotation))
            if isinstance(part, type) and issubclass(part, BaseModel)
        ]
        for part in inside:
            paths += _settings_of(part, f"{prefix}{name}.")
        if not inside:
            paths.append(f"{prefix}{name}")
    return paths


@pytest.mark.parametrize("name", FILES)
def test_every_setting_is_explained_on_the_page_and_in_the_file(name: str) -> None:
    told = help_of(FILES[name])
    assert [path for path in _settings_of(FILES[name]) if not told.get(path)] == []
    comments = _comments(name)
    assert [path for path, text in told.items() if text not in comments] == []
    assert explanations().items() >= {f"{name}.{path}": text for path, text in told.items()}.items()
