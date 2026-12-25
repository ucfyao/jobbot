from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from jobbot.apply.answers import AnswerBook, AnswerRule, from_book


def test_a_rule_without_an_answer_is_off(tmp_path: Path) -> None:
    path = tmp_path / "answers.yaml"
    path.write_text(
        "answers:\n"
        '  - match: ["salary expectation"]\n'
        '    answer: ""\n'
        '  - match: ["notice period"]\n'
        '    answer: "2 weeks"\n'
    )
    book = AnswerBook.load(path)
    assert [rule.match for rule in book.rules] == [["notice period"]]
    assert "salary" not in book.as_text()
    # An empty answer used to pick the first option of a multiple-choice question.
    assert from_book("Salary expectation?", ["80k-100k", "100k-120k"], book) is None


def test_a_rule_needs_a_keyword() -> None:
    with pytest.raises(ValidationError, match="at least one keyword"):
        AnswerRule(match=[" ", ""], answer="Yes")
    assert AnswerRule(match=[" Visa ", ""], answer="Yes").match == ["Visa"]
