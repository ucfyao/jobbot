"""Configuration: config/settings.yaml, validated. Personal facts and answers are loaded elsewhere."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

import yaml
from pydantic import BaseModel, Field

from jobbot import paths

ProviderName = Literal["claude", "codex"]


class SearchQuery(BaseModel):
    keywords: str
    location: str = "Sydney, New South Wales, Australia"
    remote_ok: bool = True


class SearchSettings(BaseModel):
    queries: list[SearchQuery] = Field(default_factory=list)
    max_age_days: int = 7
    max_per_query: int = 50
    exclude_title_words: list[str] = Field(default_factory=list)


class PlatformSettings(BaseModel):
    """Which sources run. Appliers are chosen per job from its apply link."""

    linkedin: bool = True
    ats_boards: bool = True
    seek: bool = True
    jobspy: bool = True
    workday: bool = True
    smartextract: bool = False


class GateSettings(BaseModel):
    match_threshold: int = Field(default=70, ge=0, le=100)
    max_drafts_per_run: int = 15
    drop_high_ghost_risk: bool = True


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

    daily_calls: dict[str, int] = Field(
        default_factory=lambda: {
            "enrich": 50,
            "score": 80,
            "draft": 20,
            "cover": 20,
            "answer": 60,
            "apply": 15,
        }
    )
    agent_max_steps: int = 60  # enforced by the jobbot-browser MCP guard


class SubmitSettings(BaseModel):
    auto_submit: bool = False
    auto_min_score: int = Field(default=85, ge=0, le=100)
    auto_require_no_risk_flags: bool = True


class TrackSettings(BaseModel):
    follow_up_days: int = 14
    ghost_days: int = 21


class ServerSettings(BaseModel):
    host: str = "127.0.0.1"
    port: int = 8420


class Settings(BaseModel):
    data_dir: Path = Field(default_factory=paths.default_data_dir)
    search: SearchSettings = Field(default_factory=SearchSettings)
    platforms: PlatformSettings = Field(default_factory=PlatformSettings)
    gate: GateSettings = Field(default_factory=GateSettings)
    providers: ProviderSettings = Field(default_factory=ProviderSettings)
    quota: QuotaSettings = Field(default_factory=QuotaSettings)
    submit: SubmitSettings = Field(default_factory=SubmitSettings)
    track: TrackSettings = Field(default_factory=TrackSettings)
    server: ServerSettings = Field(default_factory=ServerSettings)

    @property
    def data(self) -> paths.DataPaths:
        return paths.DataPaths(self.data_dir.expanduser())


class ConfigError(RuntimeError):
    pass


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
