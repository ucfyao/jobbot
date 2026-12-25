"""Configuration: config/settings.yaml, validated. Personal facts and answers are loaded elsewhere."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field, NonNegativeInt, ValidationError, model_validator

from jobbot import paths

ProviderName = Literal["claude", "codex"]
Paper = Literal["auto", "A4", "Letter"]
LETTER_COUNTRIES = {"united states", "united states of america", "usa", "us", "canada"}


class Where(BaseModel):
    """A place to look for work. Empty parts are left out."""

    country: str = ""  # English name: "Australia", "United States", "Germany"
    region: str = ""  # state / province / county
    city: str = ""

    def parts(self) -> list[str]:
        return [part.strip() for part in (self.city, self.region, self.country) if part.strip()]

    def text(self) -> str:
        return ", ".join(self.parts())


class WhereOverride(BaseModel):
    """The parts of search.where one search replaces. A part left unset is not written to the file."""

    country: str | None = None
    region: str | None = None
    city: str | None = None


class SearchQuery(BaseModel):
    keywords: str
    where: WhereOverride | None = None  # this search only: its non-empty parts replace those of search.where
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


class SearchSettings(BaseModel):
    where: Where = Field(default_factory=Where)
    queries: list[SearchQuery] = Field(default_factory=list)
    max_age_days: int = 7
    max_per_query: int = 50
    # Post-search filters: case-insensitive substrings.
    exclude_titles: list[str] = Field(default_factory=list)
    exclude_companies: list[str] = Field(default_factory=list)
    exclude_description_terms: list[str] = Field(default_factory=list)
    location: LocationFilters = Field(default_factory=lambda: LocationFilters())

    @property
    def active(self) -> list[SearchQuery]:
        """The searches a run makes."""
        return [query for query in self.queries if query.enabled]

    def place(self, query: SearchQuery) -> Where:
        """Where `query` searches: search.where, with the parts the query names itself."""
        if query.where is None:
            return self.where
        own = {key: value for key, value in query.where.model_dump().items() if value and value.strip()}
        return self.where.model_copy(update=own)

    def searches(self) -> list[Search]:
        """The active searches as the sources make them."""
        out = []
        for query in self.active:
            place = self.place(query)
            out.append(Search(query.keywords, place.text(), place.country.strip(), query.remote_ok))
        return out

    def location_filter(self) -> LocationFilters:
        """The filter in effect. With no accept patterns set, every part of the places searched is accepted
        ("Leeds", "England", "United Kingdom"), so a place is written only once."""
        if self.location.accept_patterns:
            return self.location
        parts = [part for query in self.active for part in self.place(query).parts()]
        accept = list(dict.fromkeys(parts))
        return LocationFilters(accept_patterns=accept, reject_patterns=self.location.reject_patterns)


class PlatformSettings(BaseModel):
    """Which sources run. Appliers are chosen per job from its apply link."""

    linkedin: bool = True
    ats_boards: bool = True
    seek: bool = False  # SEEK sits behind a Cloudflare block for automated browsers; not available yet
    jobspy: bool = True
    workday: bool = True
    smartextract: bool = False


class GateSettings(BaseModel):
    match_threshold: int = Field(default=70, ge=0, le=100)
    max_drafts_per_run: int = 15
    drop_high_ghost_risk: bool = True
    approve_min_score: int = Field(default=85, ge=0, le=100)  # what the `approve` stage lets through
    baseline_master: str = ""  # the master CV that stands for the candidate when scoring; empty: the first


class DraftSettings(BaseModel):
    """Tailoring: retries with fresh context, and how strict the validator is.

    strict: banned words are errors and the judge must pass; normal: banned words are warnings;
    lenient: banned words ignored and no judge call."""

    validation_mode: Literal["strict", "normal", "lenient"] = "normal"
    max_retries: int = Field(default=3, ge=0, le=5)
    cover_on_ready: bool = True  # marking a CV ready writes its cover letter at once
    paper: Paper = "auto"  # auto: Letter in the United States and Canada, A4 elsewhere


class StageModel(BaseModel):
    provider: ProviderName | None = None  # None: use providers.default
    model: str | None = None


class ProviderSettings(BaseModel):
    default: ProviderName = "claude"
    claude_bin: str | None = None
    codex_bin: str | None = None
    timeout_s: int = 600
    stages: dict[str, StageModel] = Field(default_factory=dict)


class QuotaSettings(BaseModel):
    """Daily caps on CLI calls per stage; a stage stops when its cap or the subscription limit is hit."""

    daily_calls: dict[str, NonNegativeInt] = Field(
        default_factory=lambda: {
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
    )
    agent_max_steps: int = 60  # enforced by the jobbot-browser MCP guard


class SubmitSettings(BaseModel):
    auto_submit: bool = False
    auto_min_score: int = Field(default=85, ge=0, le=100)
    auto_require_no_risk_flags: bool = True
    max_per_run: int = Field(default=5, ge=1, le=50)  # applications in one run from the dashboard


class TrackSettings(BaseModel):
    follow_up_days: int = 14
    ghost_days: int = 21


class MailSettings(BaseModel):
    """Gmail tracking (mail/sync.py): how far back to look, and when an email moves an application itself."""

    search_days: int = Field(default=90, ge=1, le=365)
    max_messages: int = Field(default=100, ge=1, le=500)
    auto_confidence: int = Field(default=95, ge=50, le=100)  # below it, the person confirms


class NotifySettings(BaseModel):
    """Where the brief goes after `jobbot run` (see notify.py)."""

    brief_path: Path | None = None  # default: <data_dir>/brief.md
    macos: bool = False
    command: str | None = None  # gets the brief on stdin, e.g. "curl -s -d @- ntfy.sh/my-topic"


class ServerSettings(BaseModel):
    host: str = "127.0.0.1"
    port: int = 8420


class Settings(BaseModel):
    data_dir: Path = Field(default_factory=paths.default_data_dir)
    search: SearchSettings = Field(default_factory=SearchSettings)
    platforms: PlatformSettings = Field(default_factory=PlatformSettings)
    gate: GateSettings = Field(default_factory=GateSettings)
    draft: DraftSettings = Field(default_factory=DraftSettings)
    providers: ProviderSettings = Field(default_factory=ProviderSettings)
    quota: QuotaSettings = Field(default_factory=QuotaSettings)
    submit: SubmitSettings = Field(default_factory=SubmitSettings)
    track: TrackSettings = Field(default_factory=TrackSettings)
    mail: MailSettings = Field(default_factory=MailSettings)
    notify: NotifySettings = Field(default_factory=NotifySettings)
    server: ServerSettings = Field(default_factory=ServerSettings)

    @property
    def data(self) -> paths.DataPaths:
        return paths.DataPaths(self.data_dir.expanduser())

    @property
    def paper(self) -> Literal["A4", "Letter"]:
        """The paper CVs and letters are printed on."""
        if self.draft.paper != "auto":
            return self.draft.paper
        return "Letter" if self.search.where.country.strip().lower() in LETTER_COUNTRIES else "A4"


class ConfigError(RuntimeError):
    pass


class Board(BaseModel):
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


class WorkdayTenant(BaseModel):
    """https://<tenant>.<host>.myworkdayjobs.com/<site>"""

    name: str
    tenant: str
    site: str
    host: str = "wd3"

    @property
    def base_url(self) -> str:
        return f"https://{self.tenant}.{self.host}.myworkdayjobs.com"


class CareerPage(BaseModel):
    name: str
    url: str


class Employers(BaseModel):
    """config/employers.yaml: companies whose own boards are searched directly."""

    greenhouse: list[Board] = Field(default_factory=list)
    lever: list[Board] = Field(default_factory=list)
    ashby: list[Board] = Field(default_factory=list)
    workday: list[WorkdayTenant] = Field(default_factory=list)
    career_pages: list[CareerPage] = Field(default_factory=list)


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
    return Settings.model_validate(load_yaml(path))


def load_employers(config_dir: Path | None = None) -> Employers:
    """employers.yaml is optional: without it only the search platforms run."""
    path = (config_dir or paths.config_dir()) / "employers.yaml"
    if not path.exists():
        return Employers()
    try:
        return Employers.model_validate(load_yaml(path))
    except ValidationError as error:
        raise ConfigError(f"{path}: {error}") from error
