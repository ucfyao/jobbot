"""Prompt files in llm/prompts/*.md: a `version:` front matter, then the text with $placeholders.

`$name` placeholders (string.Template) are used instead of {braces} so prompts can show JSON freely.
The version is stored with every evaluation, so results can be compared across prompt changes.
"""

from __future__ import annotations

from dataclasses import dataclass
from importlib import resources
from string import Template

import yaml


class PromptError(RuntimeError):
    pass


@dataclass(frozen=True)
class Prompt:
    name: str
    version: str
    template: str

    @property
    def id(self) -> str:
        return f"{self.name}@{self.version}"

    def render(self, **values: object) -> str:
        try:
            return Template(self.template).substitute({k: str(v) for k, v in values.items()})
        except KeyError as error:
            raise PromptError(f"prompt {self.name} needs a value for {error}") from error


def parse(name: str, text: str) -> Prompt:
    if not text.startswith("---\n") or "\n---\n" not in text[4:]:
        raise PromptError(f"prompt {name} must start with a front matter holding its version")
    head, body = text[4:].split("\n---\n", 1)
    meta = yaml.safe_load(head) or {}
    version = meta.get("version")
    if not version:
        raise PromptError(f"prompt {name} has no version")
    return Prompt(name=name, version=str(version), template=body.strip() + "\n")


def load(name: str) -> Prompt:
    item = resources.files("jobbot.llm").joinpath("prompts", f"{name}.md")
    if not item.is_file():
        raise PromptError(f"no prompt named {name}")
    return parse(name, item.read_text(encoding="utf-8"))
