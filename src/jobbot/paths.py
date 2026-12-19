"""Where config and runtime data live. Override with JOBBOT_CONFIG_DIR / JOBBOT_DATA_DIR."""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def config_dir() -> Path:
    return Path(os.environ.get("JOBBOT_CONFIG_DIR") or PROJECT_ROOT / "config").expanduser()


def default_data_dir() -> Path:
    return Path(os.environ.get("JOBBOT_DATA_DIR") or PROJECT_ROOT / "data").expanduser()


class DataPaths:
    """Layout under the data directory."""

    def __init__(self, root: Path) -> None:
        self.root = root

    @property
    def db(self) -> Path:
        return self.root / "jobbot.db"

    @property
    def output(self) -> Path:
        return self.root / "output"

    @property
    def traces(self) -> Path:
        return self.root / "traces"

    @property
    def cache(self) -> Path:
        return self.root / "cache"

    @property
    def profiles(self) -> Path:
        return self.root / "profiles"

    def job_output(self, job_id: int) -> Path:
        return self.output / str(job_id)

    def ensure(self) -> None:
        for folder in (self.root, self.output, self.traces, self.cache, self.profiles):
            folder.mkdir(parents=True, exist_ok=True)
