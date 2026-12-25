"""Answers to application questions.

In order:
1. answers.yaml: fixed answers matched by keywords.
2. Rules on the profile: phone (local digits), notice period, location, work rights, sponsorship.
3. Sensitive or policy questions (gender, salary, clearance...) without a fixed answer: the person.
4. A cover letter box: the letter written for this application, unless it still has [TODO]s.
5. A motivation box ("why this role"): a short draft by the model, grounded in the profile and the JD.
6. Anything else: the person.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

from pydantic import BaseModel, Field, field_validator

from jobbot.domain.models import CandidateProfile, Job
from jobbot.llm import prompts
from jobbot.llm.client import LLM
from jobbot.settings import ConfigModel, load_yaml

CALL = "answer_questions"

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

NOTICE_QUESTIONS = ("notice period", "when can you start", "earliest start")


class AnswerRule(ConfigModel):
    match: list[str] = Field(
        description="Words in the question; any one of them picks this answer. The first match wins."
    )
    # empty: the rule is off, the question goes to the person
    answer: str = Field(
        default="",
        description="Your answer. For a multiple-choice question, write it as one of the options. "
        "Empty: you are asked.",
    )

    @field_validator("match")
    @classmethod
    def _some_keyword(cls, value: list[str]) -> list[str]:
        words = [word.strip() for word in value if word.strip()]
        if not words:
            raise ValueError("give at least one keyword")
        return words


class AnswerBook(BaseModel):
    rules: list[AnswerRule] = Field(default_factory=list)
    account_password: str = ""  # for candidate accounts the form agent makes on ATS sites (Workday, iCIMS)

    @classmethod
    def load(cls, path: Path) -> AnswerBook:
        """The rules that have an answer: one left empty is off (an empty answer would match any option)."""
        data = load_yaml(path) if path.is_file() else {}
        rules = [AnswerRule.model_validate(item) for item in data.get("answers") or []]
        return cls(
            rules=[rule for rule in rules if rule.answer.strip()],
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
    """Whether the question asks why the person wants the job, to be answered from real experience."""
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
    """An answer the profile settles by rule, if any."""
    lowered = question.lower()
    me = profile
    if not options:
        if any(word in lowered for word in ("first name", "given name")) and me.first_name:
            return Answer(me.first_name, "rule", "profile.first_name")
        if any(word in lowered for word in ("last name", "surname", "family name")) and me.last_name:
            return Answer(me.last_name, "rule", "profile.last_name")
        asks_name = "full name" in lowered or lowered.strip(" *:?") in ("name", "your name")
        if asks_name and me.full_name:
            return Answer(me.full_name, "rule", "profile.full_name")
    code = me.phone_country_code
    if "country code" in lowered and code and options:
        pattern = re.compile(re.escape(code) + r"(?!\d)")
        if picked := next((option for option in options if pattern.search(option.replace(" ", ""))), None):
            return Answer(picked, "rule", "profile.phone_country_code")
    if ("phone" in lowered or "mobile" in lowered) and me.phone and not options:
        # The number without its code: forms that take one phone field are filled by the agent, which
        # gets the international form too (facts/profile.py contact_facts).
        return Answer(me.phone_digits, "rule", "profile.phone")
    if "email" in lowered and me.email and not options:
        return Answer(me.email, "rule", "profile.email")
    notice = me.notice_period
    asks_notice = any(phrase in lowered for phrase in NOTICE_QUESTIONS)
    if asks_notice and notice and (value := _fit(notice, options)):
        return Answer(value, "rule", "profile.notice_period")
    city = me.city.strip().lower()
    lives_there = bool(city) and city in lowered and any(w in lowered for w in ("based", "located", "live"))
    if lives_there and (value := _yes_no(options, True)):
        return Answer(value, "rule", "profile.city")
    needed = normalized(me.needs_sponsorship)
    # Yes only when the person wrote their work rights and needs no sponsorship; the rest is theirs to say.
    settled = bool(me.work_rights.strip()) and needed == "no"
    asks_rights = any(p in lowered for p in ("authorized to work", "authorised to work", "work rights"))
    if asks_rights and settled and (value := _yes_no(options, True)):
        return Answer(value, "rule", "profile.work_rights")
    if "sponsorship" in lowered and needed in ("yes", "no") and (value := _yes_no(options, needed == "yes")):
        return Answer(value, "rule", "profile.needs_sponsorship")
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
        me = self.profile
        facts = {
            "location": me.location,
            "work rights": me.work_rights,
            "needs visa sponsorship": me.needs_sponsorship,
        }
        prompt = prompts.load("answer_question").render(
            name=me.full_name,
            company=self.job.company,
            title=self.job.title,
            question=question,
            profile="\n".join(f"{name}: {value}" for name, value in facts.items() if value.strip()),
            description=self.job.description[:1500],
        )
        system = prompts.load("answer_system").render(name=me.full_name)
        return (await self.llm.complete_text(CALL, prompt, system=system)).strip()[:600]
