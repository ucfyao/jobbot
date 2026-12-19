"""The browser tools of jobbot-browser, the only tools the form agent has (design §6.3).

Each takes a CSS selector, as AIHawk's browser tools do, so its site plugins work as written; Playwright's
CSS reaches into open shadow roots, and `frame` names the iframes an element is in, outermost first, as
browser_snapshot reports them. There is no tool to run a script: one could press the send control past
the guard. Every call is checked by the guard (site, sign-in, send control, uploads, steps) and the watch
(the same calls going nowhere), and written to the trace with the account password hidden. finish_form
is how the agent reports; its answer is written to a file that jobbot reads when the CLI ends.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from jobbot.mcp.guard import Guard
from jobbot.mcp.watchdog import Watch

ACTION_TIMEOUT_MS = 6000
TEXT_CHARS = 8000
SNAPSHOT_CHARS = 16000
BLOCKED_BY = ("none", "captcha", "login", "closed", "broken_page", "missing_info", "stuck", "other")

# Every element a person can act on, in the document and its open shadow roots, with a selector for each.
SNAPSHOT_JS = r"""
() => {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) {
    for (const el of roots[i].querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  }
  const count = (sel) => { let n = 0; try { for (const r of roots) n += r.querySelectorAll(sel).length; } catch (e) { return 99; } return n; };
  window.__jb = window.__jb || 0;
  const quote = (v) => JSON.stringify(String(v));
  const selectorOf = (el) => {
    const tag = el.tagName.toLowerCase();
    if (el.id) {
      const sel = /^[A-Za-z][\w-]*$/.test(el.id) ? '#' + el.id : `[id=${quote(el.id)}]`;
      if (count(sel) === 1) return sel;
    }
    for (const attr of ['data-automation-id', 'data-testid', 'data-test', 'data-qa']) {
      const v = el.getAttribute(attr);
      if (v) { const sel = `${tag}[${attr}=${quote(v)}]`; if (count(sel) === 1) return sel; }
    }
    const name = el.getAttribute('name');
    if (name) {
      const value = (el.type === 'radio' || el.type === 'checkbox') ? `[value=${quote(el.value)}]` : '';
      const sel = `${tag}[name=${quote(name)}]${value}`;
      if (count(sel) === 1) return sel;
    }
    if (!el.hasAttribute('data-jb')) el.setAttribute('data-jb', String(++window.__jb));
    return `[data-jb="${el.getAttribute('data-jb')}"]`;
  };
  const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const byIds = (el, ids) => ids.split(/\s+/).map(id => { const n = el.getRootNode().getElementById ? el.getRootNode().getElementById(id) : document.getElementById(id); return n ? n.innerText : ''; }).join(' ');
  const labelOf = (el) => {
    if (el.getAttribute('aria-label')) return clean(el.getAttribute('aria-label'));
    if (el.getAttribute('aria-labelledby')) { const t = clean(byIds(el, el.getAttribute('aria-labelledby'))); if (t) return t; }
    let text = el.labels && el.labels.length ? clean(el.labels[0].innerText) : '';
    if (el.type === 'radio' || el.type === 'checkbox') {
      const legend = el.closest('fieldset') && el.closest('fieldset').querySelector('legend');
      if (legend) text = `${text || clean(el.value)} (${clean(legend.innerText)})`;
    }
    if (text) return text;
    if (['BUTTON', 'A'].includes(el.tagName) || el.getAttribute('role')) { const t = clean(el.innerText); if (t) return t; }
    return clean(el.getAttribute('placeholder') || el.getAttribute('title') || (['submit', 'button'].includes(el.type) ? el.value : '') || el.getAttribute('name'));
  };
  const kindOf = (el) => {
    const role = el.getAttribute('role');
    if (role) return role;
    if (el.tagName === 'INPUT') return ({checkbox: 'checkbox', radio: 'radio', file: 'file', submit: 'button', button: 'button'})[el.type] || `textbox:${el.type || 'text'}`;
    if (el.isContentEditable) return 'textbox:rich';
    return ({SELECT: 'select', TEXTAREA: 'textarea', BUTTON: 'button', A: 'link'})[el.tagName] || el.tagName.toLowerCase();
  };
  const ACT = 'input:not([type=hidden]),select,textarea,button,a[href],[role=button],[role=combobox],[role=listbox],[role=option],[role=radio],[role=checkbox],[role=switch],[role=tab],[role=menuitem],[role=textbox],[contenteditable=true]';
  const lines = [];
  for (const root of roots) for (const el of root.querySelectorAll(ACT)) {
    if (lines.length >= 300) break;
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const shown = r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    const hiddenInput = el.tagName === 'INPUT' && ['file', 'radio', 'checkbox'].includes(el.type);
    if (!shown && !hiddenInput) continue;
    const parts = [`- ${kindOf(el)} ${quote(labelOf(el))}`, `selector=${selectorOf(el)}`];
    if (el.required || el.getAttribute('aria-required') === 'true') parts.push('required');
    if (el.disabled) parts.push('disabled');
    if (!shown) parts.push('hidden');
    if (el.type === 'checkbox' || el.type === 'radio') parts.push(el.checked ? 'checked' : 'unchecked');
    else if (el.tagName === 'SELECT') {
      parts.push(`value=${quote(el.selectedOptions[0] ? el.selectedOptions[0].text : '')}`);
      parts.push(`options=${quote([...el.options].slice(0, 25).map(o => o.text.trim()).join(' | '))}`);
    } else if ('value' in el && el.tagName !== 'BUTTON' && el.type !== 'file' && el.type !== 'submit') parts.push(`value=${quote(String(el.value).slice(0, 80))}`);
    else if (el.type === 'file' && el.files && el.files.length) parts.push(`file=${quote(el.files[0].name)}`);
    if (el.getAttribute('aria-expanded')) parts.push(`expanded=${el.getAttribute('aria-expanded')}`);
    if (el.getAttribute('aria-invalid') === 'true') parts.push('invalid');
    if (shown) parts.push(`at=(${Math.round(r.x + r.width / 2)},${Math.round(r.y + r.height / 2)})`);
    lines.push(parts.join(' '));
  }
  const errors = [];
  for (const root of roots) for (const el of root.querySelectorAll('[role=alert],[aria-live=assertive],[id$="-error"],.error,.field-error,.invalid-feedback')) {
    const t = clean(el.innerText); if (t && errors.length < 10 && !errors.includes(t)) errors.push(t);
  }
  const heads = [...document.querySelectorAll('h1,h2,h3,legend')].map(h => clean(h.innerText)).filter(Boolean).slice(0, 12);
  return {headings: heads, elements: lines, errors};
}
"""

FRAME_JS = """(el) => el.id ? `iframe#${CSS.escape(el.id)}` : el.name ? `iframe[name=${JSON.stringify(el.name)}]`
  : el.title ? `iframe[title=${JSON.stringify(el.title)}]` : `iframe[src=${JSON.stringify(el.getAttribute('src') || '')}]`"""

# The words of a control, as a person reads them.
WORDS_JS = """(el) => [el.innerText, el.value, el.getAttribute('aria-label'), el.getAttribute('title')]
  .filter(v => typeof v === 'string' && v.trim()).join(' ').slice(0, 200)"""

# What the control at a point says: the button or link that would take the click.
POINT_JS = """([x, y]) => { let el = document.elementFromPoint(x, y);
  while (el && el.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
  const control = el && el.closest('button,a,[role=button],input[type=submit],input[type=button]');
  const node = control || el; if (!node) return '';
  return [node.innerText, node.value, node.getAttribute && node.getAttribute('aria-label')].filter(v => typeof v === 'string' && v.trim()).join(' ').slice(0, 200); }"""

# What pressing Enter or Space now would press: the focused control, or the form's default send button.
FOCUS_JS = """() => { let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el || el === document.body) return '';
  const words = (e) => [e.innerText, e.value, e.getAttribute('aria-label')].filter(v => typeof v === 'string' && v.trim()).join(' ');
  if (el.tagName === 'BUTTON' || el.tagName === 'A' || el.getAttribute('role') === 'button' || (el.tagName === 'INPUT' && ['submit', 'button'].includes(el.type))) return words(el);
  if (el.tagName === 'TEXTAREA' || el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete') || el.hasAttribute('aria-expanded') || el.closest('[role=listbox]')) return '';
  const form = el.form || el.closest('form'); if (!form) return '';
  const send = form.querySelector('button[type=submit],button:not([type]),input[type=submit]');
  return send ? words(send) : ''; }"""

HTML_JS = """(el) => { const copy = el.cloneNode(true); copy.querySelectorAll('script,style,svg,noscript').forEach(n => n.remove()); return copy.outerHTML; }"""


class FinishReport(BaseModel):
    """What the agent reports in finish_form, as jobbot reads it from the result file."""

    status: Literal["ready", "blocked", "sent"]
    blocked_by: str = "none"
    summary: str = ""
    submit_selector: str = ""
    submit_frame: list[str] = Field(default_factory=list)
    fields: dict[str, str] = Field(default_factory=dict)
    made_account: bool = False
    steps: int = 0


def locate(page: Any, selector: str, frame: list[str] | None = None) -> Any:
    """The locator for `selector` inside the iframes `frame` names, outermost first."""
    root = page
    for part in frame or []:
        root = root.frame_locator(part)
    return root.locator(selector)


def first_line(error: BaseException) -> str:
    text = str(error).strip().splitlines()
    return (text[0] if text else type(error).__name__)[:300]


class FormTools:
    def __init__(
        self,
        page: Callable[[], Awaitable[Any]],
        guard: Guard,
        *,
        result_path: Path,
        trace_path: Path | None = None,
        secrets: tuple[str, ...] = (),
    ) -> None:
        self._get_page = page
        self.guard = guard
        self.watch = Watch()
        self.result_path = result_path
        self.trace_path = trace_path
        self.secrets = tuple(s for s in secrets if s)
        self.stopped = ""
        self.finished = False

    async def page(self) -> Any:
        return await self._get_page()

    # ── bookkeeping ──────────────────────────────────────────────────────────

    def _hide(self, text: str) -> str:
        for secret in self.secrets:
            text = text.replace(secret, "********")
        return text

    def _trace(self, name: str, arguments: dict[str, Any], answer: str) -> None:
        if self.trace_path is None:
            return
        line = {"t": round(time.time(), 1), "tool": name, "arguments": arguments, "answer": answer[:600]}
        self.trace_path.parent.mkdir(parents=True, exist_ok=True)
        with self.trace_path.open("a", encoding="utf-8") as out:
            out.write(self._hide(json.dumps(line, ensure_ascii=False)) + "\n")

    def _write(self, report: FinishReport) -> None:
        self.result_path.parent.mkdir(parents=True, exist_ok=True)
        self.result_path.write_text(report.model_dump_json(indent=2), encoding="utf-8")

    def _stop(self, why: str) -> None:
        """The run must end: a blocked report stands in case the agent never calls finish_form."""
        if not self.stopped:
            self.stopped = why
            self._write(
                FinishReport(status="blocked", blocked_by="stuck", summary=why, steps=self.guard.steps)
            )

    async def _act(self, name: str, arguments: dict[str, Any], action: Callable[[], Awaitable[str]]) -> str:
        if self.finished:
            return "finish_form has been called: the work on this form is over. Stop now."
        if self.stopped:
            answer = (
                f"Stopped: {self.stopped}. Call finish_form now with status blocked and blocked_by stuck."
            )
            self._trace(name, arguments, answer)
            return answer
        if limit := self.guard.step():
            self._stop(f"step limit {self.guard.max_steps} reached")
            self._trace(name, arguments, limit)
            return limit
        try:
            answer = await action()
        except Exception as error:  # the model reads what went wrong and tries something else
            answer = f"Error: {first_line(error)}"
        self.watch.saw(name, arguments, answer)
        why, warning = self.watch.after()
        if why:
            self._stop(why)
            answer += f"\n\nStopped: {why}. Call finish_form now with status blocked and blocked_by stuck."
        elif warning:
            answer += f"\n\n{warning}"
        self._trace(name, arguments, answer)
        return answer

    async def _one(self, selector: str, frame: list[str] | None) -> Any:
        page = await self.page()
        found = locate(page, selector, frame)
        count = await found.count()
        if count == 0:
            raise LookupError(f"no element matches {selector}: read the page again with browser_snapshot")
        if count > 1:
            raise LookupError(
                f"{selector} matches {count} elements; give a selector for exactly one (browser_snapshot gives one)"
            )
        return found

    async def _after(self, page: Any) -> str:
        """After an action: leave a page the agent may not be on, close windows it may not use."""
        await asyncio.sleep(0.4)
        for other in list(page.context.pages):
            if other is not page and (why := self.guard.where_allowed(other.url)):
                await other.close()
                return f"A window opened at {other.url} and was closed: {why}."
        if why := self.guard.where_allowed(page.url):
            await page.go_back()
            return f"That went to {page.url}, which is refused ({why}); went back."
        return f"Now at {page.url}"

    # ── tools ────────────────────────────────────────────────────────────────

    async def snapshot(self) -> str:
        async def run() -> str:
            page = await self.page()
            blocks = [f"Page: {await page.title()} — {page.url}"]
            for frame in page.frames:
                chain: list[str] = []
                current = frame
                while current.parent_frame is not None:
                    chain.insert(0, await (await current.frame_element()).evaluate(FRAME_JS))
                    current = current.parent_frame
                try:
                    seen = await frame.evaluate(SNAPSHOT_JS)
                except Exception:  # a frame that went away while it was read
                    continue
                if not seen["elements"] and chain:
                    continue
                head = f"\nIn frame {json.dumps(chain)} (pass it as `frame`):" if chain else ""
                if seen["headings"] and not chain:
                    blocks.append("Headings: " + " / ".join(seen["headings"]))
                if seen["errors"]:
                    blocks.append(
                        f"Errors shown{' in frame' if chain else ''}: " + " / ".join(seen["errors"])
                    )
                blocks.append(head + "\n" + "\n".join(seen["elements"]))
            return "\n".join(blocks)[:SNAPSHOT_CHARS]

        return await self._act("browser_snapshot", {}, run)

    async def read_text(self, selector: str = "body", frame: list[str] | None = None) -> str:
        async def run() -> str:
            text = await locate(await self.page(), selector, frame).first.inner_text(
                timeout=ACTION_TIMEOUT_MS
            )
            return " ".join(text.split())[:TEXT_CHARS] or "(no text)"

        return await self._act("browser_read_text", {"selector": selector, "frame": frame}, run)

    async def read_html(self, selector: str, frame: list[str] | None = None) -> str:
        async def run() -> str:
            html = await locate(await self.page(), selector, frame).first.evaluate(HTML_JS)
            return str(html)[:TEXT_CHARS]

        return await self._act("browser_read_html", {"selector": selector, "frame": frame}, run)

    async def box(self, selector: str, frame: list[str] | None = None) -> str:
        async def run() -> str:
            box = await locate(await self.page(), selector, frame).first.bounding_box(
                timeout=ACTION_TIMEOUT_MS
            )
            if not box:
                return f"{selector} is not shown on the page"
            x, y = round(box["x"] + box["width"] / 2), round(box["y"] + box["height"] / 2)
            return f"centre at=({x},{y}) in viewport pixels; width {round(box['width'])}, height {round(box['height'])}"

        return await self._act("browser_box", {"selector": selector, "frame": frame}, run)

    async def click(self, selector: str, frame: list[str] | None = None) -> str:
        async def run() -> str:
            found = await self._one(selector, frame)
            if refused := self.guard.press_allowed(await found.evaluate(WORDS_JS)):
                return f"Refused: {refused}"
            await found.click(timeout=ACTION_TIMEOUT_MS)
            return "Clicked. " + await self._after(await self.page())

        return await self._act("browser_click", {"selector": selector, "frame": frame}, run)

    async def click_at(self, x: float, y: float) -> str:
        async def run() -> str:
            page = await self.page()
            if refused := self.guard.press_allowed(await page.evaluate(POINT_JS, [x, y])):
                return f"Refused: {refused}"
            await page.mouse.click(x, y)
            return f"Clicked at ({x},{y}). " + await self._after(page)

        return await self._act("browser_click_at", {"x": x, "y": y}, run)

    async def type(self, selector: str, text: str, frame: list[str] | None = None) -> str:
        async def run() -> str:
            found = await self._one(selector, frame)
            keys = await found.evaluate(
                "(el) => el.isContentEditable || el.getAttribute('role') === 'combobox' || el.hasAttribute('aria-autocomplete')"
            )
            await found.fill("", timeout=ACTION_TIMEOUT_MS)
            if keys:  # a typeahead filters its rows on key presses, which fill() does not make
                await found.press_sequentially(text, delay=25, timeout=ACTION_TIMEOUT_MS * 4)
            else:
                await found.fill(text, timeout=ACTION_TIMEOUT_MS)
            now = await found.evaluate("(el) => 'value' in el ? el.value : el.innerText")
            return f"Typed. The field now reads: {str(now)[:200]!r}"

        return await self._act("browser_type", {"selector": selector, "text": text, "frame": frame}, run)

    async def select_option(self, selector: str, option: str, frame: list[str] | None = None) -> str:
        async def run() -> str:
            found = await self._one(selector, frame)
            try:
                await found.select_option(label=option, timeout=ACTION_TIMEOUT_MS)
            except Exception:
                await found.select_option(value=option, timeout=ACTION_TIMEOUT_MS)
            chosen = await found.evaluate("(el) => el.selectedOptions[0] ? el.selectedOptions[0].text : ''")
            return f"Selected {chosen.strip()!r}."

        return await self._act(
            "browser_select_option", {"selector": selector, "option": option, "frame": frame}, run
        )

    async def upload_files(self, selector: str, paths: list[str], frame: list[str] | None = None) -> str:
        async def run() -> str:
            if refused := self.guard.upload_allowed(paths):
                return f"Refused: {refused}"
            found = await self._one(selector, frame)
            page = await self.page()
            if await found.evaluate("(el) => el.tagName === 'INPUT' && el.type === 'file'"):
                await found.set_input_files(paths, timeout=ACTION_TIMEOUT_MS)
            else:  # a button or label that opens the chooser
                if refused := self.guard.press_allowed(await found.evaluate(WORDS_JS)):
                    return f"Refused: {refused}"
                async with page.expect_file_chooser(timeout=ACTION_TIMEOUT_MS) as chooser:
                    await found.click(timeout=ACTION_TIMEOUT_MS)
                await (await chooser.value).set_files(paths)
            names = ", ".join(Path(p).name for p in paths)
            return f"Uploaded {names}. Read the page to see that the form took it."

        return await self._act(
            "browser_upload_files", {"selector": selector, "paths": paths, "frame": frame}, run
        )

    async def press_key(self, key: str) -> str:
        async def run() -> str:
            page = await self.page()
            if key in ("Enter", "NumpadEnter", " ", "Space") and (
                refused := self.guard.press_allowed(await page.evaluate(FOCUS_JS))
            ):
                return f"Refused: pressing {key} here would press the send control. {refused}"
            await page.keyboard.press(key)
            return f"Pressed {key}. " + await self._after(page)

        return await self._act("browser_press_key", {"key": key}, run)

    async def scroll_into_view(self, selector: str, frame: list[str] | None = None) -> str:
        async def run() -> str:
            await locate(await self.page(), selector, frame).first.scroll_into_view_if_needed(
                timeout=ACTION_TIMEOUT_MS
            )
            return f"Scrolled {selector} into view."

        return await self._act("browser_scroll_into_view", {"selector": selector, "frame": frame}, run)

    async def navigate(self, url: str) -> str:
        async def run() -> str:
            if refused := self.guard.where_allowed(url):
                return f"Refused: {refused}"
            page = await self.page()
            await page.goto(url, wait_until="domcontentloaded", timeout=ACTION_TIMEOUT_MS * 5)
            return await self._after(page)

        return await self._act("browser_navigate", {"url": url}, run)

    async def wait(self, seconds: float) -> str:
        async def run() -> str:
            await asyncio.sleep(max(0.0, min(seconds, 20.0)))
            return f"Waited {min(seconds, 20.0):g} seconds."

        return await self._act("browser_wait", {"seconds": seconds}, run)

    async def screenshot(self) -> bytes | str:
        shot: list[bytes] = []

        async def run() -> str:
            shot.append(await (await self.page()).screenshot(type="jpeg", quality=60))
            return "screenshot taken"

        answer = await self._act("browser_take_screenshot", {}, run)
        return shot[0] if shot else answer

    async def finish_form(self, report: FinishReport) -> str:
        if self.finished:
            return "finish_form was already called. Stop now."
        if self.stopped and report.status == "ready":
            report = report.model_copy(update={"status": "blocked", "blocked_by": "stuck"})
        if report.status == "ready":
            if not report.submit_selector:
                return "Status ready needs submit_selector, the control that sends the form. Name it, or report blocked."
            page = await self.page()
            count = await locate(page, report.submit_selector, report.submit_frame).count()
            if count != 1:
                return (
                    f"{report.submit_selector} matches {count} elements on this page, and a click sends only "
                    "the first. Name the one control that sends the form, then call finish_form again."
                )
        if report.blocked_by not in BLOCKED_BY:
            report = report.model_copy(update={"blocked_by": "other"})
        self.finished = True
        self._write(report.model_copy(update={"steps": self.guard.steps}))
        self._trace("finish_form", report.model_dump(exclude={"fields"}), "recorded")
        return "Recorded. The work on this form is over: stop now and answer with one line."
