"""What is left to set up, for the checklist on the dashboard's first page."""

from __future__ import annotations

import sqlite3
import sys
from datetime import UTC, datetime

from jobbot import paths, schedule
from jobbot.browser.login import session_info
from jobbot.browser.session import state_file
from jobbot.facts.profile import load_masters
from jobbot.server.config import ConfigDir
from jobbot.server.contracts import SetupItem, SetupView
from jobbot.settings import Settings

EXAMPLE_NAME = "Alex Example"  # the name in profile.example.yaml and the example master


def _example(config: ConfigDir, name: str) -> str:
    """An example file as `jobbot init` copies it (next to the config, or in the repository)."""
    for folder in (config.folder, paths.PROJECT_ROOT / "config"):
        if (folder / name).is_file():
            return (folder / name).read_text(encoding="utf-8")
    return ""


def setup_view(settings: Settings, config: ConfigDir, conn: sqlite3.Connection) -> SetupView:
    review = config.review()
    items: list[SetupItem] = []

    profile = config.read("profile.yaml")
    if not profile.strip():
        items.append(SetupItem(id="profile", done=False, detail="profile.yaml is missing"))
    elif any(error.startswith("profile.yaml") for error in review.errors):
        items.append(SetupItem(id="profile", done=False, detail="profile.yaml has errors (see above)"))
    elif profile == _example(config, "profile.example.yaml") or EXAMPLE_NAME in profile:
        items.append(SetupItem(id="profile", done=False, detail="still the example profile"))
    else:
        items.append(SetupItem(id="profile", done=True))

    masters = load_masters(config.folder / "masters")
    examples = load_masters(config.folder / "masters.example") or load_masters(
        paths.PROJECT_ROOT / "config" / "masters.example"
    )
    if not masters:
        items.append(SetupItem(id="masters", done=False, detail="no master CV yet"))
    elif any(text in examples.values() or EXAMPLE_NAME in text for text in masters.values()):
        items.append(SetupItem(id="masters", done=False, detail="an example master CV is still there"))
    elif review.warnings:
        items.append(SetupItem(id="masters", done=False, detail="; ".join(review.warnings)))
    else:
        items.append(SetupItem(id="masters", done=True))

    searching = bool(settings.search.active)
    none = "every search is off" if settings.search.queries else "no search terms"
    items.append(SetupItem(id="searches", done=searching, detail="" if searching else none))

    jobs = conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0]
    items.append(SetupItem(id="first_run", done=jobs > 0, detail="" if jobs else "no jobs found yet"))

    linkedin = session_info(state_file(settings.data.profiles, "linkedin"), "linkedin")
    expired = linkedin["expires_at"] is not None and linkedin["expires_at"] < datetime.now(UTC)
    detail = "" if linkedin["saved"] and not expired else ("session expired" if expired else "not signed in")
    items.append(SetupItem(id="linkedin", done=not detail, optional=True, detail=detail))

    from jobbot.mail import gmail

    mail = gmail.read_token(settings.data.profiles)
    items.append(
        SetupItem(id="gmail", done=bool(mail), optional=True, detail="" if mail else "replies not read")
    )

    on = sys.platform == "darwin" and schedule.installed() is not None
    items.append(SetupItem(id="schedule", done=on, optional=True, detail="" if on else "off"))
    return SetupView(errors=review.errors, items=items)
