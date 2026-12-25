"""What is left to set up, for the checklist on the dashboard's first page."""

from __future__ import annotations

import sqlite3
import sys
from dataclasses import asdict
from datetime import UTC, datetime

from pydantic import ValidationError

from jobbot import schedule
from jobbot.apply.answers import AnswerBook
from jobbot.browser.login import session_info
from jobbot.browser.session import state_file
from jobbot.facts.readiness import CHECKED_STAGES, STAGE_NEEDS, Missing, missing
from jobbot.server.config import ConfigDir
from jobbot.server.contracts import MissingItem, SetupItem, SetupView
from jobbot.settings import ConfigError, Settings

PROFILE_FACTS = ("name", "email", "phone", "location", "work_rights", "sponsorship")


def _labels(left: list[Missing], *keys: str) -> str:
    """The labels of the missing facts among `keys`, in the order of `keys`."""
    return ", ".join(item.label for key in keys for item in left if item.key == key)


def _has_answers(config: ConfigDir) -> bool | None:
    """Whether any fixed answer is set; None when answers.yaml does not load."""
    try:
        return bool(AnswerBook.load(config.folder / "answers.yaml").rules)
    except (ConfigError, ValidationError):
        return None


def setup_view(settings: Settings, config: ConfigDir, conn: sqlite3.Connection) -> SetupView:
    review = config.review()
    left = missing(CHECKED_STAGES, config.folder)
    items: list[SetupItem] = []

    # The CV first: reading it fills in the contact details.
    if _labels(left, "masters"):
        items.append(SetupItem(id="masters", done=False, detail="no CV yet"))
    elif review.warnings:
        items.append(SetupItem(id="masters", done=False, detail="; ".join(review.warnings)))
    else:
        items.append(SetupItem(id="masters", done=True))

    if any(error.startswith("profile.yaml") for error in review.errors):
        items.append(SetupItem(id="profile", done=False, detail="profile.yaml has errors (see above)"))
    else:
        gap = _labels(left, *PROFILE_FACTS)
        items.append(SetupItem(id="profile", done=not gap, detail=f"missing: {gap}" if gap else ""))

    wrote = not _labels(left, "preferences")
    items.append(SetupItem(id="preferences", done=wrote, detail="" if wrote else "nothing written yet"))

    gap = _labels(left, "searches", "country")
    items.append(SetupItem(id="searches", done=not gap, detail=f"missing: {gap}" if gap else ""))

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

    answered = _has_answers(config)
    answers_detail = "answers.yaml has errors (see above)" if answered is None else "none set: forms ask you"
    items.append(
        SetupItem(id="answers", done=bool(answered), optional=True, detail="" if answered else answers_detail)
    )

    return SetupView(
        errors=review.errors,
        items=items,
        missing=[MissingItem(**asdict(item)) for item in left],
        stage_needs={stage: list(keys) for stage, keys in STAGE_NEEDS.items()},
    )
