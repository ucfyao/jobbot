"""Configuration: config/settings.yaml, validated. Personal facts and answers are loaded elsewhere."""

from __future__ import annotations

from dataclasses import dataclass
from functools import cache
from importlib import resources
from pathlib import Path
from typing import Any, Literal, get_args

import yaml
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    NonNegativeInt,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic_core import PydanticUndefined

from jobbot import paths

ProviderName = Literal["claude", "codex"]
SiteName = Literal["linkedin", "indeed"]
Paper = Literal["auto", "A4", "Letter"]
LETTER_COUNTRIES = {"united states", "united states of america", "usa", "us", "canada"}


class ConfigModel(BaseModel):
    """Part of a config file. A name it does not know is an error, as a misspelt one would look saved."""

    model_config = ConfigDict(extra="forbid")


def about(text: str, default: Any = PydanticUndefined, **limits: Any) -> Any:
    """A setting, with the one explanation of it: the `?` on the dashboard shows it, and the comment in
    the file `jobbot init` writes says the same (tests/unit/test_config_help.py)."""
    return Field(default, description=text, **limits)


class Where(ConfigModel):
    """A place to look for work. Empty parts are left out."""

    country: str = about("The country, by its English name. Empty: the usual one.", "")
    region: str = about("The state, province or county. Empty: the usual one.", "")
    city: str = about("The city. Empty: the usual one.", "")

    def parts(self) -> list[str]:
        return [part.strip() for part in (self.city, self.region, self.country) if part.strip()]

    def text(self) -> str:
        return ", ".join(self.parts())


class SearchQuery(Where):
    """One search. A place it names itself replaces that part of the usual one, for this search only."""

    keywords: str = about("The job title to search for.")
    remote_ok: bool = about("Whether remote jobs count too.", True)
    enabled: bool = about("false keeps the search without making it.", True)
    master: str = about("The CV its jobs are scored with, by its file name in masters/. Empty: main.", "")


@dataclass(frozen=True)
class Search:
    """One search as the sources make it: the keywords, the place as one line, and its country."""

    keywords: str
    location: str = ""
    country: str = ""
    remote_ok: bool = True


class LocationFilters(BaseModel):
    """Location filter: a job passes when its location is empty or says remote, or
    contains an accept pattern and no reject pattern (case-insensitive substrings)."""

    accept_patterns: list[str] = Field(default_factory=list)
    reject_patterns: list[str] = Field(default_factory=list)


class SearchSettings(Where):
    """What to search for, and where: every search is made in this place unless it names its own."""

    country: str = about(
        "The country you look for work in, by its English name, such as United Kingdom. Empty: the country "
        "in your details, with its region and city.",
        "",
    )
    region: str = about("The state, province or county to search in. Optional.", "")
    city: str = about("The city to search in. Empty: the whole region or country.", "")
    sites: list[SiteName] = about(
        "The job sites to search: linkedin and indeed. The companies in employers.yaml are always searched.",
        default_factory=lambda: ["linkedin", "indeed"],
    )
    queries: list[SearchQuery] = about("What to search for: one entry per job title.", default_factory=list)
    max_age_days: int = about("Only postings from the last this many days.", 7)
    max_per_query: int = about("The most postings one search takes from one site.", 50)
    # Post-search filters: case-insensitive substrings.
    exclude_titles: list[str] = about(
        "Postings whose title holds one of these words are left out, such as intern.", default_factory=list
    )
    exclude_companies: list[str] = about(
        "Postings of companies whose name holds one of these are left out.", default_factory=list
    )
    exclude_description_terms: list[str] = about(
        "Postings whose description holds one of these are left out, such as security clearance.",
        default_factory=list,
    )
    keep_places: list[str] = about(
        "Only postings in these places are kept; remote ones always are. Empty: the places you search.",
        default_factory=list,
    )
    drop_places: list[str] = about("Postings in these places are left out.", default_factory=list)

    @property
    def active(self) -> list[SearchQuery]:
        """The searches a run makes."""
        return [query for query in self.queries if query.enabled]

    def place(self, query: SearchQuery) -> Where:
        """Where `query` searches: the usual place, with the parts the query names itself."""
        return Where(
            country=query.country.strip() or self.country,
            region=query.region.strip() or self.region,
            city=query.city.strip() or self.city,
        )

    def searches(self) -> list[Search]:
        """The active searches as the sources make them."""
        out = []
        for query in self.active:
            place = self.place(query)
            out.append(Search(query.keywords, place.text(), place.country.strip(), query.remote_ok))
        return out

    def location_filter(self) -> LocationFilters:
        """The filter in effect. With no places to keep set, every part of the places searched is accepted
        ("Leeds", "England", "United Kingdom"), so a place is written only once."""
        parts = [part for query in self.active for part in self.place(query).parts()]
        keep = self.keep_places or list(dict.fromkeys(parts))
        return LocationFilters(accept_patterns=keep, reject_patterns=self.drop_places)


class GateSettings(ConfigModel):
    match_threshold: int = about(
        "Jobs that score below this get no CV. From 0 to 100: a higher score means fewer, closer matches.",
        70,
        ge=0,
        le=100,
    )
    max_drafts_per_run: int = about("The most CVs one run writes. Each takes a few model calls.", 15)
    drop_high_ghost_risk: bool = about(
        "Leave out postings that look like ghost jobs: ones nobody is hiring for.", True
    )


class DraftSettings(ConfigModel):
    """Tailoring: retries with fresh context, and how strict the validator is."""

    validation_mode: Literal["strict", "normal", "lenient"] = about(
        "How strictly a new CV is checked against your own. strict: banned words are errors and a second "
        "model must agree; normal: banned words are warnings; lenient: no second model, so invented facts "
        "are not looked for.",
        "normal",
    )
    max_retries: int = about(
        "How often a CV that fails the check is written again, from 0 to 5.", 3, ge=0, le=5
    )
    skip_review: bool = about(
        "Approve a new CV without waiting for you, when its job scores submit.auto_min_score and up and it "
        "has nothing to check. CVs already waiting for you stay with you.",
        False,
    )
    add_skills: bool = about(
        "Let a new CV list tools the job asks for that you have not named but could pick up quickly. Each "
        "one is marked for you to check, so that CV always waits for you.",
        False,
    )
    cover_on_ready: bool = about(
        "Write a cover letter once a CV is approved, by you or by skip_review. Off: you start each one.", True
    )
    paper: Paper = about(
        "The paper size: A4, Letter, or auto for Letter in the United States and Canada and A4 elsewhere.",
        "auto",
    )


class ProviderSettings(ConfigModel):
    claude_bin: str | None = about("Where the claude program is, when jobbot does not find it.", None)
    codex_bin: str | None = about("Where the codex program is, when jobbot does not find it.", None)
    timeout_s: int = about("How many seconds one model call may take.", 600)


CallName = Literal[
    "read_career_pages",
    "read_postings",
    "score_jobs",
    "tailor_cvs",
    "check_cvs",
    "write_cover_letters",
    "fill_in_forms",
    "answer_questions",
    "read_replies",
    "read_your_cv",  # started by hand: no daily cap, and not in the file `jobbot init` writes
]


class ModelSettings(ConfigModel):
    """The model of one kind of call, and how often it may be made; its stage stops when they are used up."""

    provider: ProviderName | None = about(
        "The program that calls the model, on your own subscription: claude or codex. Left out: the one of "
        "default.",
        None,
    )
    model: str | None = about(
        "The model, such as sonnet. Left out, or a model of the other program: the one of default. With a "
        "provider of its own and no model: that program's own default.",
        None,
    )
    calls_a_day: NonNegativeInt | None = about(
        "How many times a day this call may be made; 0 turns it off.", None
    )


Models = dict[Literal["default"] | CallName, ModelSettings]


@cache
def _shipped_models() -> dict[str, dict[str, Any]]:
    """`models` of the settings.yaml that `jobbot init` writes: the only place the usual values are in."""
    file = resources.files("jobbot.facts").joinpath("templates", "settings.yaml")
    return yaml.safe_load(file.read_text(encoding="utf-8"))["models"]


class SubmitSettings(ConfigModel):
    auto_submit: bool = about(
        "Send good applications without asking you. One with something to check always waits for you. "
        "A sent application cannot be taken back.",
        False,
    )
    auto_min_score: int = about(
        "The score from which a job needs no second look from you: with draft.skip_review on its CV is "
        "approved, and with auto_submit on it is sent. One with something to check always waits for you.",
        85,
        ge=0,
        le=100,
    )
    max_per_run: int = about("The most applications one run from the dashboard fills in.", 5, ge=1, le=50)
    agent_max_steps: int = about("The most browser steps spent on one form.", 60)
    by_hand_sites: list[str] = about(
        "Sites you apply on yourself, such as example-recruiter.com. Their jobs are found and scored all the "
        "same.",
        default_factory=list,
    )


class TrackSettings(ConfigModel):
    follow_up_days: int = about("Remind you to follow up after this many days without an answer.", 14)
    ghost_days: int = about("Mark an application as having no reply after this many days.", 21)


class MailSettings(ConfigModel):
    """Gmail tracking (mail/sync.py): how far back to look, and when an email moves an application itself."""

    search_days: int = about("How many days back to look for replies.", 90, ge=1, le=365)
    max_messages: int = about("The most emails looked at in one go.", 100, ge=1, le=500)
    auto_confidence: int = about(
        "How sure jobbot must be, in percent, to change a status from an email. Below it, you confirm.",
        95,
        ge=50,
        le=100,
    )


class NotifySettings(ConfigModel):
    """Where the brief goes after `jobbot run` (see notify.py)."""

    brief_path: Path | None = about(
        "The file the summary of a run is written to. Left out: brief.md in the data folder.", None
    )
    macos: bool = about("Also show a macOS notification.", False)
    command: str | None = about(
        "A command that gets the summary on its input, such as curl -s -d @- ntfy.sh/my-topic.", None
    )


class ServerSettings(ConfigModel):
    port: int = about("The dashboard's port on this computer. Restart jobbot after a change.", 8420)


class Settings(ConfigModel):
    search: SearchSettings = Field(default_factory=SearchSettings)
    gate: GateSettings = Field(default_factory=GateSettings)
    draft: DraftSettings = Field(default_factory=DraftSettings)
    providers: ProviderSettings = Field(default_factory=ProviderSettings)
    models: Models = Field(default_factory=dict, validate_default=True)
    submit: SubmitSettings = Field(default_factory=SubmitSettings)
    track: TrackSettings = Field(default_factory=TrackSettings)
    mail: MailSettings = Field(default_factory=MailSettings)
    notify: NotifySettings = Field(default_factory=NotifySettings)
    server: ServerSettings = Field(default_factory=ServerSettings)

    @field_validator("models")
    @classmethod
    def _fill_in(cls, value: Models) -> Models:
        """What the file leaves out is as shipped: a call it does not name, the cap of one it names, and the
        program of `default`."""
        models = dict(value)
        for name, usual in _shipped_models().items():
            shipped = ModelSettings.model_validate(usual)
            given = models.get(name)  # type: ignore[call-overload]
            if given is None:
                models[name] = shipped  # type: ignore[index]
            elif name == "default":
                models["default"] = given.model_copy(update={"provider": given.provider or shipped.provider})
            elif given.calls_a_day is None:
                models[name] = given.model_copy(update={"calls_a_day": shipped.calls_a_day})  # type: ignore[index]
        if models["default"].calls_a_day is not None:
            raise ValueError("default takes no calls_a_day: each call has its own")
        return models

    @property
    def daily_calls(self) -> dict[str, int]:
        """How often each call may be made a day; one that is not here has no cap."""
        return {name: m.calls_a_day for name, m in self.models.items() if m.calls_a_day is not None}

    @property
    def writes_letters(self) -> bool:
        """Whether a missing cover letter is written without being asked for: not with its calls Off, when it
        would never come and Apply must not wait for it."""
        return self.draft.cover_on_ready and self.daily_calls.get("write_cover_letters") != 0

    @property
    def data(self) -> paths.DataPaths:
        return paths.DataPaths(paths.default_data_dir())

    @property
    def paper(self) -> Literal["A4", "Letter"]:
        """The paper CVs and letters are printed on."""
        if self.draft.paper != "auto":
            return self.draft.paper
        return "Letter" if self.search.country.strip().lower() in LETTER_COUNTRIES else "A4"


class ConfigError(RuntimeError):
    pass


class Board(ConfigModel):
    """A company's public job board: `slug` is its token on the ATS, `name` how it is displayed."""

    slug: str
    name: str = ""

    @model_validator(mode="before")
    @classmethod
    def _from_slug(cls, value: object) -> object:
        return {"slug": value} if isinstance(value, str) else value

    @property
    def company(self) -> str:
        return self.name or self.slug.replace("-", " ").title()


class WorkdayTenant(ConfigModel):
    """https://<tenant>.<host>.myworkdayjobs.com/<site>"""

    name: str
    tenant: str
    site: str
    host: str = "wd3"

    @property
    def base_url(self) -> str:
        return f"https://{self.tenant}.{self.host}.myworkdayjobs.com"


class CareerPage(ConfigModel):
    name: str
    url: str


class Employers(ConfigModel):
    """config/employers.yaml: companies whose own boards are searched directly."""

    greenhouse: list[Board] = Field(default_factory=list)
    lever: list[Board] = Field(default_factory=list)
    ashby: list[Board] = Field(default_factory=list)
    workday: list[WorkdayTenant] = Field(default_factory=list)
    career_pages: list[CareerPage] = Field(default_factory=list)


def explain(error: ValidationError) -> list[tuple[str, str]]:
    """What is wrong, in plain words, as (where in the file, message)."""
    unknown = "jobbot does not know this name here: check its spelling, or remove it"
    return [
        (
            ".".join(map(str, e["loc"])),
            unknown if e["type"] == "extra_forbidden" else e["msg"].removeprefix("Value error, "),
        )
        for e in error.errors()
    ]


def help_of(model: type[BaseModel], prefix: str = "") -> dict[str, str]:
    """The explanation of every setting of a file, by its path: "gate.match_threshold". The settings of a
    list or of the models go by their name inside one: "search.queries.keywords", "models.model"."""
    found: dict[str, str] = {}
    for name, info in model.model_fields.items():
        path = f"{prefix}{name}"
        if info.description:
            found[path] = info.description
        inside = [info.annotation, *get_args(info.annotation)]
        for part in inside:
            if isinstance(part, type) and issubclass(part, BaseModel):
                found |= help_of(part, f"{path}.")
    return found


def load_yaml(path: Path) -> dict:
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except yaml.YAMLError as error:
        raise ConfigError(f"{path} is not valid YAML: {error}") from error
    if not isinstance(data, dict):
        raise ConfigError(f"{path} must contain a mapping at the top level")
    return data


def load_settings(config_dir: Path | None = None) -> Settings:
    folder = config_dir or paths.config_dir()
    path = folder / "settings.yaml"
    if not path.exists():
        raise ConfigError(f"{path} not found: run `jobbot init` to create it from the example")
    try:
        settings = Settings.model_validate(load_yaml(path))
    except ValidationError as error:
        wrong = "; ".join(f"{loc}: {message}" for loc, message in explain(error))
        raise ConfigError(f"{path}: {wrong}") from error
    _look_near_home(settings.search, folder / "profile.yaml")
    return settings


def _look_near_home(search: SearchSettings, profile: Path) -> None:
    """With no country to search in, the person's own is meant; the region and city come along only when the
    search names neither."""
    if search.country.strip():
        return
    try:
        home = load_yaml(profile) if profile.is_file() else {}
    except ConfigError:
        return  # reported by the config check
    parts = ["country"] if search.region.strip() or search.city.strip() else ["country", "region", "city"]
    for part in parts if str(home.get("country") or "").strip() else []:
        setattr(search, part, str(home.get(part) or "").strip())


def load_employers(config_dir: Path | None = None) -> Employers:
    """employers.yaml is optional: without it only the search platforms run."""
    path = (config_dir or paths.config_dir()) / "employers.yaml"
    if not path.exists():
        return Employers()
    try:
        return Employers.model_validate(load_yaml(path))
    except ValidationError as error:
        raise ConfigError(f"{path}: {error}") from error
