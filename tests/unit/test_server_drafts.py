from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot.cli import app as cli
from jobbot.llm.provider import ProviderError
from jobbot.server import app as server
from jobbot.settings import load_settings
from tests.fakes import FakeProvider, usage_limit

URL = "/api/config/draft"
WANTS = {"name": "preferences.md"}
REPLY = {"text": "- Data engineer, mid-level\n"}


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> FakeProvider:
    provider = FakeProvider()
    monkeypatch.setattr(
        "jobbot.llm.client.build_providers", lambda _settings: {"claude": provider, "codex": provider}
    )
    return provider


@pytest.fixture
def client(empty_config_dir: Path, fake: FakeProvider) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    with TestClient(server.create_app(load_settings(), None)) as test_client:
        yield test_client


def files(folder: Path) -> dict[str, bytes]:
    return {str(p.relative_to(folder)): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def save(client: TestClient, name: str, text: str) -> None:
    assert client.put("/api/config/file", json={"name": name, "text": text}).status_code == 200


def test_it_is_drafted_from_the_cvs_and_searches_and_not_saved(
    client: TestClient,
    fake: FakeProvider,
    empty_config_dir: Path,
) -> None:
    save(client, "masters/main.md", "# Robin Sample\n\nSaved $5m with SQL\n")
    save(client, "masters/analyst.md", "# Robin Sample\n\nRetail analyst\n")
    values = {
        "search.country": "United Kingdom",
        "search.queries": [
            {"keywords": "data engineer", "city": "Leeds", "remote_ok": False},
            {"keywords": "old search", "enabled": False},
        ],
    }
    saved = client.patch("/api/config/values", json={"name": "settings.yaml", "values": values})
    assert saved.status_code == 200, saved.text
    before = files(empty_config_dir)
    fake.replies.append(REPLY)

    drafted = client.post(URL, json=WANTS)

    assert drafted.status_code == 200 and drafted.json() == REPLY
    prompt = fake.calls[0].prompt
    assert "Saved $5m with SQL" in prompt and "Retail analyst" in prompt
    assert "- data engineer, Leeds, United Kingdom, not remote" in prompt and "old search" not in prompt
    assert "(nothing yet)" in prompt  # the template's own notes are not the person's words
    assert files(empty_config_dir) == before


def test_what_is_already_written_is_given_to_build_on(
    client: TestClient,
    fake: FakeProvider,
) -> None:
    save(client, "masters/main.md", "# Robin Sample\n\nSQL\n")
    save(client, "preferences.md", "<!-- a note -->\nNo night shifts\n")
    fake.replies.append(REPLY)
    assert client.post(URL, json=WANTS).status_code == 200
    prompt = fake.calls[0].prompt
    assert "No night shifts" in prompt and "a note" not in prompt


def test_the_letter_style_has_its_own_instructions(client: TestClient, fake: FakeProvider) -> None:
    save(client, "masters/main.md", "# Robin Sample\n\nSQL\n")
    save(client, "cover_template.md", "Never mention hobbies\n")
    fake.replies += [REPLY, REPLY]
    client.post(URL, json=WANTS)
    assert client.post(URL, json={"name": "cover_template.md"}).status_code == 200
    wants, letter = fake.calls
    assert "Never mention hobbies" in letter.prompt and "Never mention hobbies" not in wants.prompt
    assert "cover letters" in letter.system and "cover letters" not in wants.system


def test_no_other_file_is_drafted(client: TestClient, fake: FakeProvider) -> None:
    assert client.post(URL, json={"name": "profile.yaml"}).status_code == 422
    assert fake.calls == []


def test_without_a_cv_no_call_is_made(client: TestClient, fake: FakeProvider) -> None:
    refused = client.post(URL, json=WANTS)
    assert refused.status_code == 422 and "Add your CV" in refused.json()["detail"]
    assert fake.calls == []


@pytest.mark.parametrize(
    ("reply", "status", "why"),
    [
        (usage_limit(), 429, str(usage_limit())),
        (ProviderError("timed out"), 502, "timed out"),
        ({"text": "  "}, 502, "empty"),
    ],
)
def test_a_failed_call_says_why(
    client: TestClient,
    fake: FakeProvider,
    reply: object,
    status: int,
    why: str,
) -> None:
    save(client, "masters/main.md", "# Robin Sample\n\nSQL\n")
    fake.replies.append(reply)
    refused = client.post(URL, json=WANTS)
    assert refused.status_code == status and why in refused.json()["detail"]


def test_searches_are_suggested_without_the_ones_there_are(
    client: TestClient, fake: FakeProvider, empty_config_dir: Path
) -> None:
    save(client, "masters/main.md", "# Robin Sample\n\nSQL\n")
    save(client, "preferences.md", "No night shifts\n")
    queries = [{"keywords": "Data Analyst"}, {"keywords": "BI developer", "enabled": False}]
    values = {"search.country": "United Kingdom", "search.queries": queries}
    client.patch("/api/config/values", json={"name": "settings.yaml", "values": values})
    before = files(empty_config_dir)
    titles = ["data analyst", "BI Developer", " Analytics  engineer ", "analytics engineer", "", *"abcdef"]
    fake.replies.append({"searches": [{"title": t, "cv": "main" if t != "a" else "gone"} for t in titles]})

    suggested = client.post("/api/searches/suggest")

    assert suggested.status_code == 200, suggested.text
    assert [s["title"] for s in suggested.json()] == ["Analytics engineer", "a", "b", "c", "d"]
    assert [s["cv"] for s in suggested.json()][:2] == ["main", ""]
    prompt = fake.calls[0].prompt
    assert "No night shifts" in prompt and "turned off" in prompt and "BI developer" in prompt
    assert files(empty_config_dir) == before


def test_no_search_is_suggested_without_a_cv(client: TestClient, fake: FakeProvider) -> None:
    assert client.post("/api/searches/suggest").status_code == 422
    assert fake.calls == []
