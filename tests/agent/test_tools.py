"""jobbot-browser's tools on a real headless browser, reached over CDP as the MCP server reaches it."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest

from jobbot.browser.chrome import open_agent_browser
from jobbot.mcp.server import AgentConfig, build
from jobbot.mcp.tools import FinishReport, FormTools

pytestmark = [pytest.mark.browser, pytest.mark.usefixtures("quick_waits")]
FORM = Path(__file__).resolve().parents[1] / "fixtures" / "agent" / "form.html"


@pytest.fixture
async def browser(tmp_path: Path) -> AsyncIterator[tuple[str, Any]]:
    async with open_agent_browser(tmp_path / "profile", headless=True) as (cdp, page):
        await page.goto(FORM.as_uri())
        yield cdp, page


def tools_for(cdp: str, tmp_path: Path, **overrides: Any) -> tuple[Any, FormTools]:
    cv = tmp_path / "cv.pdf"
    cv.write_bytes(b"%PDF-1.4 test")
    config = AgentConfig.model_validate(
        {
            "cdp_url": cdp,
            "hosts": [],
            "uploads": [cv],
            "result_path": tmp_path / "result.json",
            "trace_path": tmp_path / "trace.jsonl",
        }
        | overrides
    )
    return build(config)


async def test_snapshot_lists_controls_with_selectors_frames_and_shadow_roots(
    browser: Any, tmp_path: Path
) -> None:
    cdp, _ = browser
    _, tools = tools_for(cdp, tmp_path)
    seen = await tools.snapshot()
    assert 'textbox:text "First Name *" selector=#first_name required' in seen
    assert 'checkbox "I agree to the privacy policy" selector=#consent required unchecked' in seen
    assert 'options="Select | Australia | New Zealand"' in seen
    assert 'file "Resume/CV *"' not in seen or "selector=#resume" in seen
    assert 'textbox:text "City" selector=#city' in seen  # inside an open shadow root
    assert 'In frame ["iframe#extra"]' in seen and "selector=#ref" in seen
    assert "Headings: Backend Engineer at Acme" in seen


async def test_the_form_is_filled_through_the_tools(browser: Any, tmp_path: Path) -> None:
    cdp, page = browser
    _, tools = tools_for(cdp, tmp_path)
    assert "now reads: 'Alex'" in await tools.type("#first_name", "Alex")
    assert "now reads: 'Sydney'" in await tools.type("#city", "Sydney")
    assert "now reads: 'FRIEND'" in await tools.type("#ref", "FRIEND", ["iframe#extra"])
    assert "Selected 'Australia'" in await tools.select_option("#country", "Australia")
    cv = str(tmp_path / "cv.pdf")
    assert "Uploaded cv.pdf" in await tools.upload_files(
        "[aria-labelledby='upload-label-resume'] button", [cv]
    )
    assert await page.inner_text("#filename") == "cv.pdf"
    assert "Clicked" in await tools.click("#consent")
    assert await page.is_checked("#consent")
    assert "centre at=(" in await tools.box("text=Sign in with Google")
    assert "Why Acme?" in await tools.read_text("form")
    assert "<textarea" in await tools.read_html("form")


async def test_the_guard_refuses_what_only_jobbot_or_nobody_may_do(browser: Any, tmp_path: Path) -> None:
    cdp, page = browser
    _, tools = tools_for(cdp, tmp_path)
    assert "only jobbot sends it" in await tools.click("#send")
    assert "another account" in await tools.click("#google")
    box = await page.locator("#send").bounding_box()
    assert "only jobbot sends it" in await tools.click_at(box["x"] + 5, box["y"] + 5)
    await page.focus("#first_name")
    assert "would press the send control" in await tools.press_key("Enter")
    assert "Refused" in await tools.navigate("https://www.google.com/")
    assert "not one of this application's files" in await tools.upload_files("#resume", ["/etc/hosts"])
    assert "matches" in await tools.click("button")  # several buttons: name one
    assert await page.locator("#send").is_visible()  # nothing was sent


async def test_finish_form_checks_the_send_control_and_writes_the_report(
    browser: Any, tmp_path: Path
) -> None:
    cdp, _ = browser
    _, tools = tools_for(cdp, tmp_path)
    many = FinishReport(status="ready", summary="filled", submit_selector="button")
    assert "matches 3 elements" in await tools.finish_form(many)
    assert not (tmp_path / "result.json").exists()
    ready = FinishReport(
        status="ready", summary="filled", submit_selector="#send", fields={"First Name": "Alex"}
    )
    assert "Recorded" in await tools.finish_form(ready)
    report = FinishReport.model_validate_json((tmp_path / "result.json").read_text())
    assert report.submit_selector == "#send" and report.fields == {"First Name": "Alex"}
    assert "is over" in await tools.snapshot()


async def test_step_limit_stops_the_run_and_leaves_a_report(browser: Any, tmp_path: Path) -> None:
    cdp, _ = browser
    _, tools = tools_for(cdp, tmp_path, max_steps=2)
    await tools.read_text()
    await tools.read_text("h1")
    assert "step limit (2)" in await tools.read_text("form")
    report = FinishReport.model_validate_json((tmp_path / "result.json").read_text())
    assert (report.status, report.blocked_by) == ("blocked", "stuck")
    late = FinishReport(status="ready", summary="done", submit_selector="#send")
    await tools.finish_form(late)
    assert FinishReport.model_validate_json((tmp_path / "result.json").read_text()).status == "blocked"


async def test_the_trace_hides_the_account_password(browser: Any, tmp_path: Path) -> None:
    cdp, _ = browser
    _, tools = tools_for(cdp, tmp_path, secrets=["hunter2-secret"])
    await tools.type("#first_name", "hunter2-secret")
    trace = (tmp_path / "trace.jsonl").read_text()
    assert "hunter2-secret" not in trace and "********" in trace
    assert json.loads(trace.splitlines()[0])["tool"] == "browser_type"


async def test_tools_are_served_over_mcp(browser: Any, tmp_path: Path) -> None:
    cdp, _ = browser
    server, _ = tools_for(cdp, tmp_path)
    names = {tool.name for tool in await server.list_tools()}
    assert {"browser_snapshot", "browser_click", "browser_upload_files", "finish_form"} <= names
    assert not any("evaluate" in name for name in names)  # no scripts: they could press send past the guard
    result = await server.call_tool("browser_type", {"selector": "#email", "text": "alex@example.com"})
    assert "alex@example.com" in result.content[0].text  # type: ignore[union-attr]
