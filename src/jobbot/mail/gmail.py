"""Gmail through its API, read-only, with the person's own OAuth client (as job-ops does it).

The person creates a "Desktop app" OAuth client in Google Cloud and gives jobbot its JSON (pasted on
the Accounts page, or `jobbot login gmail --client file.json`). It is kept as
<data>/profiles/gmail_client.json next to the token, out of the config folder, since it holds a secret.
Authorizing runs the OAuth code flow with PKCE against a loopback address and keeps the refresh token in
<data>/profiles/gmail_token.json, readable only by the person. Only the gmail.readonly scope is asked for.
"""

from __future__ import annotations

import asyncio
import base64
import contextlib
import hashlib
import json
import os
import secrets
import threading
import time
import webbrowser
from collections.abc import Callable
from dataclasses import dataclass
from email.utils import parsedate_to_datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from queue import Queue
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse

import httpx
from bs4 import BeautifulSoup

SCOPE = "https://www.googleapis.com/auth/gmail.readonly"
AUTH_URI = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URI = "https://oauth2.googleapis.com/token"
REVOKE_URI = "https://oauth2.googleapis.com/revoke"
API = "https://gmail.googleapis.com/gmail/v1/users/me"
CLIENT_FILE = "gmail_client.json"
TOKEN_FILE = "gmail_token.json"


class GmailError(RuntimeError):
    pass


class NotConnected(GmailError):
    """No client file or no token: the person has to set Gmail up or authorize again."""


@dataclass(frozen=True)
class Client:
    client_id: str
    client_secret: str


@dataclass(frozen=True)
class Message:
    id: str
    thread_id: str
    sender: str
    subject: str
    snippet: str
    received_at: str  # ISO 8601, UTC
    body: str


def parse_client(text: str) -> Client:
    try:
        data = json.loads(text)
        section = data.get("installed") or data.get("web") or data
        return Client(str(section["client_id"]), str(section["client_secret"]))
    except (ValueError, KeyError, TypeError, AttributeError) as error:
        raise GmailError("not a Google OAuth client JSON (it needs client_id and client_secret)") from error


def load_client(profiles: Path) -> Client:
    path = profiles / CLIENT_FILE
    if not path.is_file():
        raise NotConnected("no Gmail OAuth client yet: add one on the Accounts page")
    return parse_client(path.read_text(encoding="utf-8"))


def save_client(profiles: Path, text: str) -> Client:
    client = parse_client(text)
    _write_private(profiles / CLIENT_FILE, json.dumps({"installed": client.__dict__}))
    return client


def token_path(profiles: Path) -> Path:
    return profiles / TOKEN_FILE


def read_token(profiles: Path) -> dict[str, Any] | None:
    path = token_path(profiles)
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        return None


def _write_private(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def _write_token(profiles: Path, token: dict[str, Any]) -> None:
    _write_private(token_path(profiles), json.dumps(token))


# ── Authorizing ──────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Authorization:
    url: str  # where the person signs in and allows read access
    state: str
    verifier: str
    redirect_uri: str


def begin(client: Client, redirect_uri: str) -> Authorization:
    verifier = secrets.token_urlsafe(64)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    state = secrets.token_urlsafe(24)
    query = {
        "client_id": client.client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": SCOPE,
        "access_type": "offline",
        "prompt": "consent",  # always hand back a refresh token
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return Authorization(f"{AUTH_URI}?{urlencode(query)}", state, verifier, redirect_uri)


async def finish(
    client: Client, auth: Authorization, code: str, profiles: Path, http: httpx.AsyncClient
) -> str:
    """Trade the code for tokens and keep them; returns the account's address."""
    response = await http.post(
        TOKEN_URI,
        data={
            "client_id": client.client_id,
            "client_secret": client.client_secret,
            "code": code,
            "code_verifier": auth.verifier,
            "grant_type": "authorization_code",
            "redirect_uri": auth.redirect_uri,
        },
    )
    data = _json(response, "token exchange")
    if not data.get("refresh_token"):
        raise GmailError(
            "Google gave no refresh token: remove jobbot's access in your Google account and retry"
        )
    token = {
        "refresh_token": data["refresh_token"],
        "access_token": data.get("access_token", ""),
        "expires_at": time.time() + float(data.get("expires_in", 0)) - 60,
    }
    profile = _json(await http.get(f"{API}/profile", headers=_auth(token["access_token"])), "profile")
    token["email"] = profile.get("emailAddress", "")
    _write_token(profiles, token)
    return token["email"]


async def disconnect(profiles: Path, http: httpx.AsyncClient) -> None:
    token = read_token(profiles)
    if token and token.get("refresh_token"):
        with contextlib.suppress(httpx.HTTPError):  # removing the file is what matters here
            await http.post(REVOKE_URI, data={"token": token["refresh_token"]})
    token_path(profiles).unlink(missing_ok=True)


# ── Reading ──────────────────────────────────────────────────────────────────


def _auth(access_token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {access_token}"}


def _json(response: httpx.Response, what: str) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError:
        data = {}
    if response.status_code >= 400:
        detail = data.get("error_description") or data.get("error") or response.text[:200]
        if isinstance(detail, dict):
            detail = detail.get("message", detail)
        raise GmailError(f"Gmail {what} failed ({response.status_code}): {detail}")
    return data


class Gmail:
    def __init__(self, client: Client, profiles: Path, http: httpx.AsyncClient) -> None:
        self.client = client
        self.profiles = profiles
        self.http = http
        token = read_token(profiles)
        if not token or not token.get("refresh_token"):
            raise NotConnected(
                "Gmail is not connected: connect it on the Accounts page or with `jobbot login gmail`"
            )
        self.token = token

    async def _access(self) -> str:
        if self.token.get("access_token") and self.token.get("expires_at", 0) > time.time():
            return self.token["access_token"]
        response = await self.http.post(
            TOKEN_URI,
            data={
                "client_id": self.client.client_id,
                "client_secret": self.client.client_secret,
                "refresh_token": self.token["refresh_token"],
                "grant_type": "refresh_token",
            },
        )
        if response.status_code == 400 and "invalid_grant" in response.text:
            # Google drops tokens of apps in "testing" after 7 days, and when access is removed.
            raise NotConnected("Gmail access expired: connect it again on the Accounts page")
        data = _json(response, "token refresh")
        self.token |= {
            "access_token": data["access_token"],
            "expires_at": time.time() + data["expires_in"] - 60,
        }
        _write_token(self.profiles, self.token)
        return self.token["access_token"]

    async def search(self, query: str, limit: int) -> list[str]:
        ids: list[str] = []
        page = ""
        while len(ids) < limit:
            params = {"q": query, "maxResults": str(min(100, limit - len(ids)))}
            if page:
                params["pageToken"] = page
            data = _json(
                await self.http.get(f"{API}/messages", params=params, headers=_auth(await self._access())),
                "search",
            )
            ids += [m["id"] for m in data.get("messages", [])]
            page = data.get("nextPageToken", "")
            if not page:
                break
        return ids[:limit]

    async def message(self, gmail_id: str) -> Message:
        data = _json(
            await self.http.get(
                f"{API}/messages/{gmail_id}", params={"format": "full"}, headers=_auth(await self._access())
            ),
            "message",
        )
        payload = data.get("payload") or {}
        headers = {h.get("name", "").lower(): h.get("value", "") for h in payload.get("headers", [])}
        try:
            received = (
                parsedate_to_datetime(headers.get("date", "")).astimezone().isoformat(timespec="seconds")
            )
        except (TypeError, ValueError):
            received = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        return Message(
            id=data["id"],
            thread_id=data.get("threadId", ""),
            sender=headers.get("from", ""),
            subject=headers.get("subject", ""),
            snippet=data.get("snippet", ""),
            received_at=received,
            body=body_text(payload),
        )


def _decode(data: str) -> str:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", errors="replace")


def body_text(payload: dict[str, Any]) -> str:
    """The message's text: its text/plain part, else its HTML as text."""
    plain: list[str] = []
    html: list[str] = []

    def walk(part: dict[str, Any]) -> None:
        mime = part.get("mimeType", "")
        data = (part.get("body") or {}).get("data")
        if data and mime == "text/plain":
            plain.append(_decode(data))
        elif data and mime == "text/html":
            html.append(_decode(data))
        for child in part.get("parts") or []:
            walk(child)

    walk(payload)
    if plain:
        return "\n".join(plain).strip()
    return "\n".join(BeautifulSoup(h, "html.parser").get_text("\n") for h in html).strip()


async def authorize_here(client: Client, profiles: Path, say: Callable[[str], None]) -> str:
    """The OAuth flow for a terminal: open the browser, catch the redirect on a loopback port."""
    codes: Queue[dict[str, str]] = Queue()

    class Catch(BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 - the stdlib's name
            params = {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}
            if "code" in params or "error" in params:
                codes.put(params)
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"<p>jobbot: done, you can close this tab.</p>")

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002 - the stdlib name
            pass

    server = HTTPServer(("127.0.0.1", 0), Catch)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        auth = begin(client, f"http://127.0.0.1:{server.server_port}/")
        say(f"Allow read access in the browser. If it did not open, visit:\n{auth.url}")
        webbrowser.open(auth.url)
        params = await asyncio.to_thread(codes.get, True, 300)
    finally:
        server.shutdown()
    if params.get("state") != auth.state or "code" not in params:
        raise GmailError(f"not authorized: {params.get('error', 'the answer did not match')}")
    async with httpx.AsyncClient(timeout=30) as http:
        return await finish(client, auth, params["code"], profiles, http)
