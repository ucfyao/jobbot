"""Configuration: config/settings.yaml, validated. Personal facts and answers are loaded elsewhere."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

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

from jobbot import paths

ProviderName = Literal["claude", "codex"]
Paper = Literal["auto", "A4", "Letter"]
LETTER_COUNTRIES = {"united states", "united states of america", "usa", "us", "canada"}


class ConfigModel(BaseModel):
    """Part of a config file. A name it does not know is an error, as a misspelt one would look saved."""

    model_config = ConfigDict(extra="forbid")


class Where(ConfigModel):
    """A place to look for work. Empty parts are left out."""

    country: str = ""  # English name: "Australia", "United States", "Germany"
    region: str = ""  # state / province / county
    city: str = ""

    def parts(self) -> list[str]:
        return [part.strip() for part in (self.city, self.region, self.country) if part.strip()]

    def text(self) -> str:
        return ", ".join(self.parts())


class SearchQuery(Where):
    """One search. A place it names itself replaces that part of the usual one, for this search only."""

    keywords: str
    remote_ok: bool = True
    enabled: bool = True  # off: kept, but not searched
    master: str = ""  # the master CV its jobs are scored with; empty: the default one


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

    queries: list[SearchQuery] = Field(default_factory=list)
    max_age_days: int = 7
    max_per_query: int = 50
    # Post-search filters: case-insensitive substrings.
    exclude_titles: list[str] = Field(default_factory=list)
    exclude_companies: list[str] = Field(default_factory=list)
    exclude_description_terms: list[str] = Field(default_factory=list)
    keep_places: list[str] = Field(default_factory=list)  # empty: the places searched
    drop_places: list[str] = Field(default_factory=list)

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


class PlatformSettings(ConfigModel):
    """Which sources run. Appliers are chosen per job from its apply link."""

    linkedin: bool = True
    ats_boards: bool = True
    seek: bool = False  # SEEK sits behind a Cloudflare block for automated browsers; not available yet
    jobspy: bool = True
    workday: bool = True
    smartextract: bool = False


class GateSettings(ConfigModel):
    match_threshold: int = Field(default=70, ge=0, le=100)
    max_drafts_per_run: int = 15
    drop_high_ghost_risk: bool = True
    approve_min_score: int = Field(default=85, ge=0, le=100)  # what the `approve` stage lets through
    baseline_master: str = ""  # the master CV scoring compares jobs with; empty: main, else the first


class DraftSettings(ConfigModel):
    """Tailoring: retries with fresh context, and how strict the validator is.

    strict: banned words are errors and the judge must pass; normal: banned words are warnings;
    lenient: banned words ignored and no judge call."""

    validation_mode: Literal["strict", "normal", "lenient"] = "normal"
    max_retries: int = Field(default=3, ge=0, le=5)
    cover_on_ready: bool = True  # marking a CV ready writes its cover letter at once
    paper: Paper = "auto"  # auto: Letter in the United States and Canada, A4 elsewhere


class ProviderSettings(ConfigModel):
    default: ProviderName = "claude"
    claude_bin: str | None = None
    codex_bin: str | None = None
    timeout_s: int = 600


StageName = Literal[
    "discover", "enrich", "score", "draft", "judge", "cover", "answer", "apply", "mail", "import"
]
# Model calls a day where settings.yaml says nothing. Reading a CV ("import") is not counted out.
CALLS_A_DAY: dict[StageName, int] = {
    "discover": 10,
    "enrich": 50,
    "score": 80,
    "draft": 20,
    "judge": 30,
    "cover": 20,
    "answer": 60,
    "apply": 15,
    "mail": 50,
}


class StageSettings(ConfigModel):
    """The model of a step, and how often it may be called; the step stops when its calls are used up."""

    provider: ProviderName | None = None  # None: use providers.default
    model: str | None = None  # None: the CLI's own default
    calls_a_day: NonNegativeInt | None = None  # None: the step's default


def _stage_defaults(given: dict[StageName, StageSettings]) -> dict[StageName, StageSettings]:
    """Every step with a daily cap, whatever settings.yaml leaves out."""
    stages = dict(given)
    for name, calls in CALLS_A_DAY.items():
        stage = stages.get(name, StageSettings())
        if stage.calls_a_day is None:
            stages[name] = stage.model_copy(update={"calls_a_day": calls})
    return stages


class SubmitSettings(ConfigModel):
    auto_submit: bool = False
    auto_min_score: int = Field(default=85, ge=0, le=100)
    auto_require_no_risk_flags: bool = True
    max_per_run: int = Field(default=5, ge=1, le=50)  # applications in one run from the dashboard
    agent_max_steps: int = 60  # browser steps per form, enforced by the jobbot-browser MCP guard
    by_hand_sites: list[str] = Field(default_factory=list)  # domains the person applies on themselves


class TrackSettings(ConfigModel):
    follow_up_days: int = 14
    ghost_days: int = 21


class MailSettings(ConfigModel):
    """Gmail tracking (mail/sync.py): how far back to look, and when an email moves an application itself."""

    search_days: int = Field(default=90, ge=1, le=365)
    max_messages: int = Field(default=100, ge=1, le=500)
    auto_confidence: int = Field(default=95, ge=50, le=100)  # below it, the person confirms


class NotifySettings(ConfigModel):
    """Where the brief goes after `jobbot run` (see notify.py)."""

    brief_path: Path | None = None  # default: <data_dir>/brief.md
    macos: bool = False
    command: str | None = None  # gets the brief on stdin, e.g. "curl -s -d @- ntfy.sh/my-topic"


class ServerSettings(ConfigModel):
    host: str = "127.0.0.1"
    port: int = 8420


class Settings(ConfigModel):
    data_dir: Path = Field(default_factory=paths.default_data_dir)
    search: SearchSettings = Field(default_factory=SearchSettings)
    platforms: PlatformSettings = Field(default_factory=PlatformSettings)
    gate: GateSettings = Field(default_factory=GateSettings)
    draft: DraftSettings = Field(default_factory=DraftSettings)
    providers: ProviderSettings = Field(default_factory=ProviderSettings)
    stages: dict[StageName, StageSettings] = Field(default_factory=lambda: _stage_defaults({}))
    submit: SubmitSettings = Field(default_factory=SubmitSettings)
    track: TrackSettings = Field(default_factory=TrackSettings)
    mail: MailSettings = Field(default_factory=MailSettings)
    notify: NotifySettings = Field(default_factory=NotifySettings)
    server: ServerSettings = Field(default_factory=ServerSettings)

    @field_validator("stages")
    @classmethod
    def _caps(cls, value: dict[StageName, StageSettings]) -> dict[StageName, StageSettings]:
        return _stage_defaults(value)

    @property
    def daily_calls(self) -> dict[str, int]:
        """The calls each step may make a day; a step that is not here has no cap."""
        return {name: s.calls_a_day for name, s in self.stages.items() if s.calls_a_day is not None}

    @property
    def data(self) -> paths.DataPaths:
        return paths.DataPaths(self.data_dir.expanduser())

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
        return Settings.model_validate(load_yaml(path))
    except ValidationError as error:
        wrong = "; ".join(f"{loc}: {message}" for loc, message in explain(error))
        raise ConfigError(f"{path}: {wrong}") from error


def load_employers(config_dir: Path | None = None) -> Employers:
    """employers.yaml is optional: without it only the search platforms run."""
    path = (config_dir or paths.config_dir()) / "employers.yaml"
    if not path.exists():
        return Employers()
    try:
        return Employers.model_validate(load_yaml(path))
    except ValidationError as error:
        raise ConfigError(f"{path}: {error}") from error
