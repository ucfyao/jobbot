"""What a run does, stage by stage. One rule for every name, here and under `models` in settings.yaml: a verb
and what it is done to; only `auto_apply` goes by the term job sites use. What the person reads is made from
the name (`title`), never written a second time.

A stage is work, not a status: which applications each one takes is in db/repo.py (`_PENDING_SQL`), and what
it may change in domain/state.py.
"""

from __future__ import annotations

from enum import StrEnum


class Stage(StrEnum):
    """In the order of a run."""

    FIND_JOBS = "find_jobs"
    READ_POSTINGS = "read_postings"
    SCORE_JOBS = "score_jobs"
    TAILOR_CVS = "tailor_cvs"
    APPROVE_CVS = "approve_cvs"
    WRITE_COVER_LETTERS = "write_cover_letters"
    AUTO_APPLY = "auto_apply"
    CHECK_REPLIES = "check_replies"


def title(name: str) -> str:
    """ "tailor_cvs" as the person reads it: "Tailor CVs" (webapp/src/lib/steps.ts titleOf)."""
    words = [{"cv": "CV", "cvs": "CVs"}.get(word, word) for word in name.split("_")]
    text = " ".join(words)
    return text[:1].upper() + text[1:]
