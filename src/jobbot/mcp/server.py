"""jobbot-browser: the MCP server the form agent drives a page through (design §6.3).

The claude/codex CLI starts it as `python -m jobbot.mcp.server <agent.json>`; the file names the browser
(its CDP address, opened by browser/chrome.py), the form's site, the files to upload, the step limit and
where to write the report. The agent gets these tools and no others: no files, no shell, no mailbox.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Annotated, Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.utilities.types import Image
from pydantic import BaseModel, Field

from jobbot.mcp.guard import Guard
from jobbot.mcp.tools import FinishReport, FormTools

Frame = Annotated[
    list[str] | None,
    Field(
        description="The iframes the element is in, outermost first, exactly as browser_snapshot gives them."
    ),
]


class AgentConfig(BaseModel):
    cdp_url: str
    hosts: list[str]
    blocked_sso: list[str] = Field(default_factory=list)
    uploads: list[Path] = Field(default_factory=list)
    max_steps: int = 60
    result_path: Path
    trace_path: Path | None = None
    secrets: list[str] = Field(default_factory=list)


class Browser:
    """The page the agent works on, reached over CDP on first use."""

    def __init__(self, cdp_url: str) -> None:
        self.cdp_url = cdp_url
        self._playwright: Any = None
        self._page: Any = None

    async def page(self) -> Any:
        if self._page is None or self._page.is_closed():
            from patchright.async_api import async_playwright

            if self._playwright is None:
                self._playwright = await async_playwright().start()
            browser = await self._playwright.chromium.connect_over_cdp(self.cdp_url)
            pages = [page for context in browser.contexts for page in context.pages]
            self._page = pages[0] if pages else await browser.contexts[0].new_page()
        return self._page


def build(config: AgentConfig, page: Any = None) -> tuple[MCPServer, FormTools]:
    browser = Browser(config.cdp_url)
    guard = Guard(config.hosts, config.blocked_sso, list(config.uploads), config.max_steps)

    async def current() -> Any:
        return page if page is not None else await browser.page()

    tools = FormTools(
        current,
        guard,
        result_path=config.result_path,
        trace_path=config.trace_path,
        secrets=tuple(config.secrets),
    )
    server = MCPServer(
        "jobbot-browser",
        instructions="Tools to fill one job application form in an open browser page. End with finish_form.",
    )

    @server.tool()
    async def browser_snapshot() -> str:
        """Read the page: headings, errors shown, and every control with its label, value, a selector to
        use with the other tools, its frame if it is in an iframe, and its centre `at` in viewport pixels."""
        return await tools.snapshot()

    @server.tool()
    async def browser_read_text(selector: str = "body", frame: Frame = None) -> str:
        """The visible text of the element (the whole page by default)."""
        return await tools.read_text(selector, frame)

    @server.tool()
    async def browser_read_html(selector: str, frame: Frame = None) -> str:
        """The element's HTML, without scripts and styles: to find generated ids or how a list is built."""
        return await tools.read_html(selector, frame)

    @server.tool()
    async def browser_box(selector: str, frame: Frame = None) -> str:
        """The centre of the element in viewport pixels, for browser_click_at. Text selectors such as
        `text=United Kingdom` work too and reach into shadow roots."""
        return await tools.box(selector, frame)

    @server.tool()
    async def browser_click(selector: str, frame: Frame = None) -> str:
        """Click the one element the selector matches. A control that sends the application is refused:
        name it in finish_form instead."""
        return await tools.click(selector, frame)

    @server.tool()
    async def browser_click_at(x: float, y: float) -> str:
        """Click a point in viewport pixels, as browser_snapshot's `at` or browser_box give it."""
        return await tools.click_at(x, y)

    @server.tool()
    async def browser_type(selector: str, text: str, frame: Frame = None) -> str:
        """Replace the field's text with `text`; a typeahead gets key presses so its rows appear."""
        return await tools.type(selector, text, frame)

    @server.tool()
    async def browser_select_option(selector: str, option: str, frame: Frame = None) -> str:
        """Choose an option of a native <select>, by its label or its value."""
        return await tools.select_option(selector, option, frame)

    @server.tool()
    async def browser_upload_files(selector: str, paths: list[str], frame: Frame = None) -> str:
        """Give files to a file input, or to the button or label that opens the file chooser. Only the
        application's own files, at the paths given in the task, are accepted."""
        return await tools.upload_files(selector, paths, frame)

    @server.tool()
    async def browser_press_key(key: str) -> str:
        """Press a key on the focused element, such as ArrowDown, Enter, Escape or Tab."""
        return await tools.press_key(key)

    @server.tool()
    async def browser_scroll_into_view(selector: str, frame: Frame = None) -> str:
        """Scroll the element into view, also inside a form that scrolls in its own container."""
        return await tools.scroll_into_view(selector, frame)

    @server.tool()
    async def browser_navigate(url: str) -> str:
        """Open an address on the form's own site."""
        return await tools.navigate(url)

    @server.tool()
    async def browser_wait(seconds: float) -> str:
        """Wait up to 20 seconds for the page to change."""
        return await tools.wait(seconds)

    @server.tool()
    async def browser_take_screenshot() -> Image | str:
        """A picture of the page as it is now."""
        shot = await tools.screenshot()
        return Image(data=shot, format="jpeg") if isinstance(shot, bytes) else shot

    @server.tool()
    async def finish_form(
        status: Annotated[
            str,
            Field(
                description="ready: every required field is filled and the send control is named. "
                "blocked: the form cannot be finished. "
                "sent: only after jobbot sent the form, when the page confirms it."
            ),
        ],
        summary: Annotated[str, Field(description="What you wrote in each field, or why you are blocked.")],
        blocked_by: Annotated[
            str,
            Field(
                description="none when ready or sent. Else one of: captcha, login, closed, broken_page, "
                "missing_info, stuck, other."
            ),
        ] = "none",
        submit_selector: Annotated[
            str, Field(description="CSS selector of the one control that sends the form; empty unless ready.")
        ] = "",
        submit_frame: Frame = None,
        fields: Annotated[
            dict[str, str] | None, Field(description="Each field's label and what you put in it.")
        ] = None,
        made_account: Annotated[
            bool, Field(description="True only if you created a candidate account on this site just now.")
        ] = False,
    ) -> str:
        """End your work on this form. Call it exactly once: it is how you report."""
        if status not in ("ready", "blocked", "sent"):
            return "status must be ready, blocked or sent."
        report = FinishReport(
            status=status,  # type: ignore[arg-type]
            blocked_by=blocked_by,
            summary=summary,
            submit_selector=submit_selector,
            submit_frame=submit_frame or [],
            fields=fields or {},
            made_account=made_account,
        )
        return await tools.finish_form(report)

    return server, tools


def main() -> None:
    config = AgentConfig.model_validate_json(Path(sys.argv[1]).read_text(encoding="utf-8"))
    server, _ = build(config)
    server.run("stdio")


if __name__ == "__main__":
    main()
