"""The agent applier: a model fills any other form through jobbot-browser; code sends it (design §6.3).

Flow:
1. open the persistent agent browser (browser/chrome.py) at the form's link (a site plugin may lead it to
   the form's own path);
2. run the claude/codex CLI with jobbot-browser as its only tools, the fill rules plus the site plugins as
   instructions, and the CV, candidate facts, fixed answers and cover letter as the task (one `apply` call);
3. read the agent's finish_form report: blocked ends here; ready in a dry run ends here;
4. otherwise hand the filled form to `approve` and, on yes, press the send control in code. A page that
   confirms the send ends it. One that shows another step or refuses fields goes back to the agent, which
   fills it and names the next control or says the page confirms the send (at most AFTER_SEND_ROUNDS
   more calls), for forms in steps such as iCIMS. The person approves once per application.
"""

from __future__ import annotations

import asyncio
import json
import re
import sys
from collections.abc import Callable
from contextlib import AbstractAsyncContextManager
from datetime import UTC, datetime
from pathlib import Path
from textwrap import shorten
from typing import Any

from jobbot.apply.answers import AnswerBook, normalized
from jobbot.apply.base import ApplyContext, ApplyOutcome, Approve, Blocked, Filled, OutcomeKind
from jobbot.apply.easy_apply import EasyApplyRun, Given
from jobbot.apply.router import Sites
from jobbot.apply.submit import screenshot
from jobbot.browser.chrome import open_agent_browser
from jobbot.domain.models import BlockReason, CandidateProfile, Job
from jobbot.facts.profile import candidate_context, contact_facts
from jobbot.llm import prompts
from jobbot.mcp.guard import allowed_hosts
from jobbot.mcp.plugins.loader import Plugin, guidance, plugin_for
from jobbot.mcp.server import AgentConfig
from jobbot.mcp.tools import FinishReport, locate

SERVER = "jobbot-browser"
SITE_NOTE = "About this site. Where this differs from the rules above, the rules above win:"
AFTER_SEND_ROUNDS = 2
SETTLE_S = 20
SUMMARY_CHARS = 2000
CONFIRMED = re.compile(
    r"thank(?:s| you) for (?:applying|your application|submitting)|application (?:has been |was )?"
    r"(?:successfully )?(?:received|submitted|sent)|we(?:'ve| have) received your application"
    r"|successfully (?:submitted|applied)|application complete",
    re.IGNORECASE,
)
CONFIRMED_PATH = re.compile(
    r"/(?:thanks|thank-you|thankyou|confirmation|submitted|success|completed)\b", re.I
)
BLOCKED = {
    "captcha": BlockReason.CAPTCHA,
    "login": BlockReason.LOGIN,
    "closed": BlockReason.CLOSED,
    "broken_page": BlockReason.BROKEN_PAGE,
    "missing_info": BlockReason.MISSING_INFO,
    "stuck": BlockReason.STUCK,
}
AFTER_SEND = (
    "jobbot pressed the send control you named. Read the page now. If it confirms the application was "
    "received, call finish_form with status sent and its words in the summary. If it shows the next step of "
    "the same application, or errors on fields, fill or fix them and call finish_form with status ready and "
    "the control that sends that step. Anything else: status blocked."
)

Browser = Callable[[Path], AbstractAsyncContextManager[tuple[str, Any]]]


def brief(summary: str) -> str:
    """What the agent says about the form, whole unless it is very long, and then cut between words."""
    return shorten(summary, SUMMARY_CHARS, placeholder="…")


def confirmed(url: str, text: str) -> bool:
    return bool(CONFIRMED.search(text) or CONFIRMED_PATH.search(url.split("?")[0]))


async def page_state(page: Any) -> tuple[str, str]:
    try:
        return page.url, " ".join((await page.inner_text("body", timeout=3000)).split())
    except Exception:
        return page.url, ""


async def settled(page: Any, before: tuple[str, str]) -> tuple[str, str]:
    """Wait until the page differs from `before` and reads the same twice, or SETTLE_S seconds."""
    last = before
    for _ in range(SETTLE_S):
        await asyncio.sleep(1)
        now = await page_state(page)
        if now != before and now == last:
            return now
        last = now
    return last


class AgentApplier:
    name = "agent"

    def __init__(
        self,
        llm: Any,
        profile: CandidateProfile,
        book: AnswerBook,
        *,
        plugins: tuple[Plugin, ...],
        sites: Sites,
        profile_dir: Path,
        traces: Path,
        max_steps: int = 60,
        browser: Browser | None = None,
        cover_text: str = "",
    ) -> None:
        self.llm = llm
        self.profile = profile
        self.book = book
        self.plugins = plugins
        self.sites = sites
        self.profile_dir = profile_dir
        self.traces = traces
        self.max_steps = max_steps
        self.browser = browser or (lambda folder: open_agent_browser(folder))
        self.cover_text = cover_text
        self.run = EasyApplyRun()

    def source_of(self, answer: str) -> str:
        """Where an answer the agent put in came from, as far as jobbot can tell: "rule" (answers.yaml),
        "config" (the profile), else "agent" (its own reading of the CV, or a guess, worth checking)."""
        value = normalized(answer)
        if value in {normalized(rule.answer) for rule in self.book.rules}:
            return "rule"
        personal = self.profile.personal
        known = [
            personal.first_name,
            personal.last_name,
            personal.full_name,
            personal.email,
            personal.phone,
            personal.phone_digits,
            personal.phone_international,
            personal.location,
            personal.linkedin_url,
            personal.github_url,
            personal.website_url,
            *personal.address.model_dump().values(),
            self.profile.education_level,
        ]
        known += [*self.profile.work_authorization.values(), *self.profile.availability.values()]
        return "config" if value and value in {normalized(v) for v in known if str(v).strip()} else "agent"

    def can_handle(self, job: Job) -> bool:
        return (job.apply_url or job.url).startswith(("http://", "https://", "file://"))

    def form_url(self, job: Job) -> str:
        url = job.apply_url or job.url
        site = plugin_for(url, self.plugins)
        return site.form_url(url) if site else url

    # ── one agent call ───────────────────────────────────────────────────────

    def _brief(self, ctx: ApplyContext, form_url: str, round_note: str) -> str:
        cv_text = ctx.cv_path.with_name("cv.txt")
        account = (
            f"The account password, for an account on this site: {self.book.account_password}"
            if self.book.account_password
            else "There is no account password: a site that needs an account ends the form (blocked, login)."
        )
        return prompts.load("agent_brief").render(
            form_url=form_url,
            title=ctx.job.title,
            company=ctx.job.company,
            cv_file=ctx.cv_path,
            cover_file=ctx.cover_path or "(none)",
            account=account,
            round=f"\n{round_note}\n" if round_note else "",
            cv=cv_text.read_text(encoding="utf-8") if cv_text.is_file() else "(see the CV file)",
            facts="\n".join(
                part for part in (contact_facts(self.profile), candidate_context(self.profile)) if part
            )
            or "(none)",
            answers=self.book.as_text(),
            cover=self.cover_text or "(none)",
        )

    async def _call(
        self, ctx: ApplyContext, cdp: str, folder: Path, form_url: str, n: int, note: str
    ) -> FinishReport:
        site = plugin_for(form_url, self.plugins)
        result = folder / f"result-{n}.json"
        config = AgentConfig(
            cdp_url=cdp,
            hosts=allowed_hosts(form_url, site.hosts if site else ()),
            blocked_sso=self.sites.blocked_sso,
            uploads=[ctx.cv_path, *([ctx.cover_path] if ctx.cover_path else [])],
            max_steps=self.max_steps,
            result_path=result,
            trace_path=folder / "trace.jsonl",
            secrets=[self.book.account_password] if self.book.account_password else [],
        )
        agent_json, mcp_json = folder / "agent.json", folder / "mcp.json"
        agent_json.write_text(config.model_dump_json(), encoding="utf-8")
        server = {"command": sys.executable, "args": ["-m", "jobbot.mcp.server", str(agent_json)]}
        mcp_json.write_text(json.dumps({"mcpServers": {SERVER: server}}), encoding="utf-8")
        system = prompts.load("agent_fill").render()
        if about := guidance(form_url, self.plugins):
            system += f"\n\n{SITE_NOTE}\n\n{about}"
        try:
            done = await self.llm.run_agent(
                "apply",
                self._brief(ctx, form_url, note),
                system=system,
                mcp_config=mcp_json,
                allowed_tools=[f"mcp__{SERVER}"],
            )
        finally:  # the config holds the account password
            agent_json.unlink(missing_ok=True)
            mcp_json.unlink(missing_ok=True)
        if not result.is_file():
            ended = (getattr(done, "output", "") or "no answer")[:200]
            return FinishReport(
                status="blocked", blocked_by="other", summary=f"the agent ended without finish_form: {ended}"
            )
        return FinishReport.model_validate_json(result.read_text(encoding="utf-8"))

    # ── the application ──────────────────────────────────────────────────────

    def _blocked(self, report: FinishReport, shot: Path | None) -> ApplyOutcome:
        reason = BLOCKED.get(report.blocked_by, BlockReason.OTHER)
        detail = brief(report.summary) or report.blocked_by
        blocked = Blocked(reason=reason, detail=detail, screenshot=shot, steps=report.steps)
        return ApplyOutcome(kind=OutcomeKind.BLOCKED, blocked=blocked, screenshot=shot)

    async def apply(self, ctx: ApplyContext, approve: Approve) -> ApplyOutcome:
        self.run = EasyApplyRun()
        self.llm.quota.check("apply")  # before a browser opens for nothing
        folder = self.traces / str(ctx.application.id) / f"agent-{datetime.now(UTC):%Y%m%d-%H%M%S}"
        folder.mkdir(parents=True, exist_ok=True)
        form_url = self.form_url(ctx.job)
        async with self.browser(self.profile_dir) as (cdp, page):
            await page.goto(form_url, wait_until="domcontentloaded", timeout=60_000)
            report = await self._call(ctx, cdp, folder, form_url, 1, "")
            self.run.answers = [Given(q, a, self.source_of(a)) for q, a in report.fields.items()]
            shot = await screenshot(page, folder / "filled.png")
            if report.status != "ready":
                return self._blocked(report, shot)
            filled = Filled(
                submit_selector=report.submit_selector,
                summary=f"{ctx.job.company} — {ctx.job.title}: {brief(report.summary)}",
                fields=report.fields,
                sources={given.question: given.source for given in self.run.answers},
                screenshot=shot,
                steps=report.steps,
            )
            if ctx.dry_run:
                return ApplyOutcome(
                    kind=OutcomeKind.DRY_RUN, filled=filled, screenshot=shot, trace_dir=folder
                )
            if not await approve(filled):
                return ApplyOutcome(
                    kind=OutcomeKind.DECLINED, filled=filled, screenshot=shot, trace_dir=folder
                )
            return await self._send(ctx, cdp, folder, form_url, page, report, filled)

    async def _send(
        self,
        ctx: ApplyContext,
        cdp: str,
        folder: Path,
        form_url: str,
        page: Any,
        report: FinishReport,
        filled: Filled,
    ) -> ApplyOutcome:
        for n in range(2, AFTER_SEND_ROUNDS + 3):
            before = await page_state(page)
            try:
                await locate(page, report.submit_selector, report.submit_frame).click(timeout=10_000)
            except Exception as error:
                shot = await screenshot(page, folder / "not-sent.png")
                detail = f"the send control did not respond, so nothing was sent: {str(error)[:200]}"
                blocked = Blocked(reason=BlockReason.BROKEN_PAGE, detail=detail, screenshot=shot)
                return ApplyOutcome(
                    kind=OutcomeKind.BLOCKED, blocked=blocked, screenshot=shot, trace_dir=folder
                )
            url, text = await settled(page, before)
            shot = await screenshot(page, folder / f"sent-{n - 1}.png")
            if confirmed(url, text):
                return ApplyOutcome(
                    kind=OutcomeKind.SUBMITTED, filled=filled, evidence=f"confirmed at {url}", screenshot=shot
                )
            if n > AFTER_SEND_ROUNDS + 1:
                break
            report = await self._call(ctx, cdp, folder, form_url, n, AFTER_SEND)
            self.run.answers += [Given(q, a, self.source_of(a)) for q, a in report.fields.items()]
            if report.status == "sent":
                return ApplyOutcome(
                    kind=OutcomeKind.SUBMITTED, filled=filled, evidence=brief(report.summary), screenshot=shot
                )
            if report.status != "ready":
                evidence = f"sent, then: {brief(report.summary)}"
                return ApplyOutcome(
                    kind=OutcomeKind.UNCONFIRMED, filled=filled, evidence=evidence, screenshot=shot
                )
        evidence = f"sent; the page did not confirm it ({page.url})"
        return ApplyOutcome(kind=OutcomeKind.UNCONFIRMED, filled=filled, evidence=evidence, trace_dir=folder)
