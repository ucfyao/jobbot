from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot.cli import app as cli
from jobbot.llm.provider import PdfUnsupported, ProviderError
from jobbot.server import app as server
from jobbot.settings import load_settings
from tests.fakes import FakeProvider, usage_limit
from tests.unit.test_cv_import import REPLY

PDF = {"Content-Type": "application/pdf"}
TEXT = {"Content-Type": "text/plain"}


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


def test_a_cv_is_read_and_nothing_is_written(
    client: TestClient, fake: FakeProvider, empty_config_dir: Path
) -> None:
    before = files(empty_config_dir)
    fake.replies.append(REPLY)
    found = client.post("/api/cv/import", content=b"%PDF-1.7 x", headers=PDF)
    assert found.status_code == 200, found.text
    body = found.json()
    assert body["name"] == "main" and body["markdown"].startswith("# Robin Sample")
    assert body["contact"]["phone"] == "7700 900123" and "github_url" not in body["contact"]
    assert files(empty_config_dir) == before


def test_a_second_cv_is_named_after_its_role(
    client: TestClient, fake: FakeProvider, empty_config_dir: Path
) -> None:
    client.put("/api/config/file", json={"name": "masters/main.md", "text": "# Robin Sample\n"})
    fake.replies.append(REPLY)
    assert client.post("/api/cv/import", content="Robin", headers=TEXT).json()["name"] == "data-engineer"


@pytest.mark.parametrize(
    ("content", "kind", "status"),
    [
        (b"PK\x03\x04", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", 415),
        (b"not a pdf", "application/pdf", 422),
        (b"   ", "text/plain", 422),
        (b"\xff\xfe", "text/plain", 422),
        (b"%PDF-" + b"0" * (10 * 1024 * 1024), "application/pdf", 413),
    ],
)
def test_what_cannot_be_read_costs_no_call(
    client: TestClient, fake: FakeProvider, content: bytes, kind: str, status: int
) -> None:
    refused = client.post("/api/cv/import", content=content, headers={"Content-Type": kind})
    assert refused.status_code == status and isinstance(refused.json()["detail"], str)
    assert fake.calls == []


@pytest.mark.parametrize(
    ("error", "status"),
    [(PdfUnsupported("paste the text"), 422), (usage_limit(), 429), (ProviderError("timed out"), 502)],
)
def test_a_failed_call_says_why(
    client: TestClient, fake: FakeProvider, error: Exception, status: int
) -> None:
    fake.replies.append(error)
    refused = client.post("/api/cv/import", content=b"%PDF-1", headers=PDF)
    assert refused.status_code == status and str(error) in refused.json()["detail"]
