from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot.cli import app as cli
from jobbot.render.pdf import build_master_html
from jobbot.server import app as server
from jobbot.settings import load_settings


@pytest.fixture
def client(empty_config_dir: Path) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    with TestClient(server.create_app(load_settings(), None)) as test_client:
        yield test_client


def test_a_master_is_laid_out_as_written() -> None:
    html = build_master_html(
        "# Robin Sample\n\n<!-- a note -->\n## Skills\nTools: SQL\nLanguages: Python\n\n"
        "### Analyst, Acme (2020)\n- Cut costs\n\n| A | B |\n|---|---|\n| 1 | 2 |\n",
        "main",
        "Letter",
    )
    assert "<h1>Robin Sample</h1>" in html and "<li>Cut costs</li>" in html and "<td>1</td>" in html
    assert "<strong>Tools:</strong> SQL<br" in html and "size: Letter;" in html
    assert "a note" not in html


def test_a_master_shows_the_contact_details_unless_it_has_its_own() -> None:
    plain = build_master_html(
        "# Robin\n\n## Summary\nx", "main", location="Leeds", contact="r@example.com | <b>"
    )
    assert '<div class="location">Leeds</div><div class="contact">r@example.com | &lt;b&gt;</div>' in plain
    own = build_master_html("# Robin\n\nme@example.org\n\n## Summary\nx", "main", contact="r@example.com")
    assert "me@example.org" in own and "r@example.com" not in own


def test_a_master_cannot_run_or_load_anything() -> None:
    html = build_master_html("<script>x()</script>\n\n![p](http://example.com/p.png)", "<main>")
    assert "<script" not in html and "<img" not in html and "<title>&lt;main&gt;</title>" in html


def test_a_master_is_previewed_and_nothing_is_kept(
    client: TestClient, empty_config_dir: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    printed: list[tuple[str, Path]] = []

    async def fake(html: str, out: Path) -> Path:
        printed.append((html, out))
        out.write_bytes(b"%PDF-1")
        return out

    monkeypatch.setattr("jobbot.render.pdf.render_pdf", fake)
    (empty_config_dir / "masters").mkdir()
    (empty_config_dir / "masters" / "main.md").write_text("# Robin", encoding="utf-8")
    shown = client.get("/api/cv/preview", params={"name": "masters/main.md"})
    assert (shown.status_code, shown.content) == (200, b"%PDF-1")
    assert shown.headers["content-type"] == "application/pdf"
    assert "<h1>Robin</h1>" in printed[0][0] and not printed[0][1].exists()


@pytest.mark.parametrize("name", ["masters/none.md", "masters/../profile.yaml", "profile.yaml"])
def test_only_a_master_is_previewed(client: TestClient, name: str) -> None:
    assert client.get("/api/cv/preview", params={"name": name}).status_code == 404
