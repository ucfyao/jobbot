"""Answers to application questions (v1 application_answers.py + linkedin_apply.ask_ai).

In order:
1. answers.yaml: fixed answers matched by keywords (what v1 kept in profile.yaml).
2. v1's rules on the profile: phone (local digits), notice period, location, work rights, sponsorship.
3. Sensitive or policy questions (gender, salary, clearance...) without a fixed answer: the person.
4. A cover letter box: the letter written for this application, unless it still has [TODO]s.
5. A motivation box ("why this role"): a short draft by the model, grounded in the profile and the JD.
6. Anything else: the person.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, Field

from jobbot.domain.models import CandidateProfile, Job
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.settings import load_yaml

STAGE = "answer"

MANUAL_PATTERNS = (
    r"\bgender\b",
    r"\bdisabil",
    r"\bethnic",
    r"\brace\b",
    r"\bcriminal\b",
    r"\bconvict",
    r"\bsalary\b",
    r"\bcompensation\b",
    r"\bclearance\b",
)


class AnswerRule(BaseModel):
    match: list[str]
    answer: str
    sensitive: bool = False


class AnswerBook(BaseModel):
    rules: list[AnswerRule] = Field(default_factory=list)
    account_password: str = ""  # for candidate accounts the form agent makes on ATS sites (Workday, iCIMS)

    @classmethod
    def load(cls, path: Path) -> AnswerBook:
        data = load_yaml(path) if path.is_file() else {}
        return cls(
            rules=[AnswerRule.model_validate(item) for item in data.get("answers") or []],
            account_password=str(data.get("account_password") or ""),
        )

    def as_text(self) -> str:
        """The fixed answers as lines the form agent reads (the password is given apart)."""
        return "\n".join(f"{' / '.join(rule.match)}: {rule.answer}" for rule in self.rules) or "(none)"


@dataclass(frozen=True)
class Answer:
    value: str | None  # None: the person must answer
    source: str  # config | rule | cover | model | human
    reason: str = ""


def normalized(value: object) -> str:
    return " ".join(str(value).split()).casefold()


def pick_option(options: list[str], wanted: str) -> str | None:
    """The option equal to `wanted`, else the one starting with it ("Yes" for "Yes, I have")."""
    target = normalized(wanted)
    exact = next((o for o in options if normalized(o) == target), None)
    return exact or next((o for o in options if normalized(o).startswith(target)), None)


def _yes_no(options: list[str], value: bool) -> str | None:
    return pick_option(options, "yes" if value else "no")


def is_motivation_field(question: str, field_type: str) -> bool:
    """v1 `is_grounded_motivation_field`."""
    lowered = question.lower()
    return field_type == "textarea" and any(word in lowered for word in ("motivation", "interested", "why"))


def _fit(value: str, options: list[str]) -> str | None:
    return pick_option(options, value) if options else value


def from_book(question: str, options: list[str], book: AnswerBook) -> Answer | None:
    lowered = question.lower()
    for rule in book.rules:
        if any(word.lower() in lowered for word in rule.match):
            value = _fit(rule.answer, options)
            if value is not None:
                return Answer(value, "config", f"answers.yaml: {rule.match[0]}")
    return None


def from_profile(
    question: str, field_type: str, options: list[str], profile: CandidateProfile
) -> Answer | None:
    """v1 `answer_from_profile`, on jobbot's profile."""
    lowered = question.lower()
    personal = profile.personal
    if ("phone" in lowered or "mobile" in lowered) and personal.phone and not options:
        digits = re.sub(r"\D", "", personal.phone)
        if personal.phone.strip().startswith("+61") and digits.startswith("61"):
            digits = digits[2:]  # v1: LinkedIn asks for the country code separately
        return Answer(digits, "rule", "profile.phone")
    if "email" in lowered and personal.email and not options:
        return Answer(personal.email, "rule", "profile.email")
    notice = profile.availability.get("notice_period")
    if "notice period" in lowered and notice and (value := _fit(notice, options)):
        return Answer(value, "rule", "profile.availability.notice_period")
    city = personal.location.split(",")[0].strip().lower()
    lives_there = bool(city) and city in lowered and any(w in lowered for w in ("based", "located", "live"))
    if lives_there and (value := _yes_no(options, True)):
        return Answer(value, "rule", "profile.location")
    rights = profile.work_authorization
    asks_rights = any(p in lowered for p in ("authorized to work", "authorised to work", "work rights"))
    if asks_rights and rights and (value := _yes_no(options, True)):
        return Answer(value, "rule", "profile.work_authorization")
    needed = normalized(rights.get("sponsorship_needed", ""))
    if "sponsorship" in lowered and needed in ("yes", "no") and (value := _yes_no(options, needed == "yes")):
        return Answer(value, "rule", "profile.work_authorization.sponsorship_needed")
    return None


class Answerer:
    def __init__(
        self,
        profile: CandidateProfile,
        book: AnswerBook,
        llm: LLM | None = None,
        *,
        job: Job | None = None,
        cover_letter: str = "",
    ) -> None:
        self.profile = profile
        self.book = book
        self.llm = llm
        self.job = job
        self.cover_letter = cover_letter

    def for_job(self, job: Job, cover_letter: str) -> Answerer:
        return Answerer(self.profile, self.book, self.llm, job=job, cover_letter=cover_letter)

    async def answer(self, question: str, field_type: str, options: list[str]) -> Answer:
        if found := from_book(question, options, self.book):
            return found
        if found := from_profile(question, field_type, options, self.profile):
            return found
        lowered = question.lower()
        if any(re.search(pattern, lowered) for pattern in MANUAL_PATTERNS):
            return Answer(None, "human", "sensitive or policy-controlled field")
        if field_type == "textarea" and re.search(r"\bcover\s+letter\b", lowered):
            if self.cover_letter and "[todo" not in self.cover_letter.lower():
                return Answer(self.cover_letter, "cover", "cover letter for this application")
            return Answer(None, "human", "no finished cover letter")
        if is_motivation_field(question, field_type) and self.llm is not None and self.job is not None:
            return Answer(await self._draft(question), "model", "grounded draft for review")
        return Answer(None, "human", "no verified answer")

    async def _draft(self, question: str) -> str:
        assert self.llm is not None and self.job is not None
        personal = self.profile.personal
        facts = [
            f"location: {personal.location}",
            *(f"{k}: {v}" for k, v in self.profile.work_authorization.items()),
        ]
        prompt = prompts.load("answer_question").render(
            name=personal.full_name,
            company=self.job.company,
            title=self.job.title,
            question=question,
            profile="\n".join(facts),
            description=self.job.description[:1500],
        )
        system = prompts.load("answer_system").render(name=personal.full_name)
        return (await self.llm.complete_text(STAGE, prompt, system=system)).strip()[:600]
