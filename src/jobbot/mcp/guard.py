"""What the form agent may do, checked in our code on every tool call (design §6.3).

The model is told these rules too, but they hold whatever it reasons: it stays on the form's site, never
uses a third-party sign-in, never presses a control that sends the application (jobbot sends it after
the person approves), uploads only the application's own files, and stops after a number of steps.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

# A control whose words send the application. Next / Continue / Review only move a step and stay allowed.
SUBMIT_WORDS = re.compile(
    r"\bsubmit\b|\bsend (?:my |your |the |this )?application\b|\bcomplete (?:my |your |the )?application\b"
    r"|\bfinish (?:my |your |the )?application\b|^\s*send\s*$"
    # the same in the languages the site plugins meet
    r"|\bbewerbung (?:ab)?senden\b|\babsenden\b|\bversturen\b|\benviar candidatura\b|\binvia candidatura\b"
    r"|\benvoyer (?:ma |la )?candidature\b|\bsoumettre\b|\bsenden\b",
    re.IGNORECASE,
)
# A sign-in through another account: never "Sign in with" / "Apply with" anything.
SSO_WORDS = re.compile(
    r"\b(?:sign ?in|log ?in|sign ?up|register|continue|apply|connect)\s+(?:with|using|via|through)\s+"
    r"(?:google|linkedin|apple|microsoft|indeed|facebook|github|seek|yahoo|dropbox)\b",
    re.IGNORECASE,
)


def parent_domain(host: str) -> str:
    """boards.greenhouse.io -> greenhouse.io, acme.wd3.myworkdayjobs.com -> wd3.myworkdayjobs.com."""
    labels = host.split(".")
    return ".".join(labels[1:]) if len(labels) >= 3 else host


def allowed_hosts(form_url: str, plugin_hosts: tuple[str, ...] = ()) -> list[str]:
    """The form's own host, its parent domain, and the hosts its site plugin names."""
    host = (urlsplit(form_url).hostname or "").lower()
    hosts = [host, parent_domain(host), *plugin_hosts] if host else list(plugin_hosts)
    return list(dict.fromkeys(h for h in hosts if h))


# Third-party sign-in the agent must never use. A safety rule, not a setting.
BLOCKED_SSO = ("accounts.google.com", "login.microsoftonline.com", "www.linkedin.com/oauth")


@dataclass
class Guard:
    hosts: list[str]
    uploads: list[Path] = field(default_factory=list)
    max_steps: int = 60
    steps: int = 0

    def where_allowed(self, url: str) -> str:
        """Why the agent may not be at `url`, or ""."""
        parts = urlsplit(url)
        if parts.scheme in ("about", "data", "blob") or (parts.scheme == "file" and not any(self.hosts)):
            return ""
        host = (parts.hostname or "").lower()
        target = f"{host}{parts.path}"
        if any(target.startswith(sso) for sso in BLOCKED_SSO):
            return f"{host} is a third-party sign-in: never sign in through another account"
        if not any(host == known or host.endswith("." + known) for known in self.hosts):
            return f"{host or url} is not the form's site: stay on {', '.join(self.hosts) or 'the form page'}"
        return ""

    def press_allowed(self, words: str) -> str:
        """Why a control with these words may not be pressed, or ""."""
        text = " ".join(words.split())[:200]
        if SUBMIT_WORDS.search(text):
            return (
                f"'{text}' sends the application, and only jobbot sends it, after the person approves. "
                "If every required field is filled, call finish_form with status ready and this control's "
                "selector."
            )
        if SSO_WORDS.search(text):
            return (
                f"'{text}' signs in through another account: never do that. "
                "Use the site's own form, or report blocked."
            )
        return ""

    def upload_allowed(self, paths: list[str]) -> str:
        allowed = {path.resolve() for path in self.uploads}
        for path in paths:
            if Path(path).expanduser().resolve() not in allowed:
                names = ", ".join(str(p) for p in self.uploads)
                return f"{path} is not one of this application's files; upload only: {names}"
        return ""

    def step(self) -> str:
        """Count one browser action; why the run must end now, or ""."""
        self.steps += 1
        if self.steps > self.max_steps:
            return (
                f"The step limit ({self.max_steps}) is reached. Call finish_form now: status ready if every "
                "required field is filled, else blocked with blocked_by stuck."
            )
        return ""
