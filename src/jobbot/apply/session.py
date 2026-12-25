"""One apply run, wired as both the CLI and the dashboard use it.

The appliers, their browser sessions, the answers and the liveness client are set up here; who
approves a send and who answers a question only the person can is the caller's: the terminal for
`jobbot apply`, the dashboard's submit queue for a run started there.
"""

from __future__ import annotations

import contextlib
import sqlite3
from collections.abc import Awaitable, Callable, Collection
from typing import Literal

from jobbot import paths
from jobbot.apply.base import Applier, Approve, finished_cover
from jobbot.apply.router import Route
from jobbot.domain.models import Application, Job
from jobbot.domain.stages import Stage
from jobbot.facts.profile import Material
from jobbot.pipeline.apply import ApplyReport, Hold
from jobbot.settings import Settings

Manual = Callable[[str], Awaitable[Literal["continue", "later", "skip"]]]
NO_LINKEDIN = "LinkedIn jobs are waiting: run `jobbot login linkedin` first."


async def apply_ready(
    settings: Settings,
    conn: sqlite3.Connection,
    material: Material,
    *,
    approve: Approve,
    manual: Manual,
    dry_run: bool = True,
    limit: int | None = 20,
    only: Collection[int] | None = None,
    need_letter: bool = False,
    warn: Callable[[str], None] = lambda _: None,
    hold: Hold | None = None,
) -> ApplyReport:
    """`hold` (see pipeline.apply.fill) is given by a run that has other stages and ends them itself."""
    from functools import partial

    import httpx

    from jobbot.apply.agent import AgentApplier
    from jobbot.apply.answers import AnswerBook, Answerer
    from jobbot.apply.easy_apply import EasyApplyApplier
    from jobbot.apply.email import EmailApplier
    from jobbot.apply.router import route
    from jobbot.browser.session import open_session, state_file
    from jobbot.db import repo
    from jobbot.llm.client import LLM
    from jobbot.mcp.plugins.loader import load_plugins
    from jobbot.pipeline.apply import apply, fill
    from jobbot.sources.liveness import Liveness, liveness

    folder = paths.config_dir()
    book = AnswerBook.load(folder / "answers.yaml")
    llm = LLM(settings, conn)
    answerer = Answerer(material.profile, book, llm)
    plugins = load_plugins(folder / "plugins")
    state = state_file(settings.data.profiles, "linkedin")
    pending = repo.pending(conn, Stage.APPLY_TO_JOBS, limit, only=only, with_letter=need_letter)
    jobs = [job for app in pending if (job := repo.get_job(conn, app.job_id))]
    needs_linkedin = any(route(job, settings.submit.by_hand_sites) == Route.EASY_APPLY for job in jobs)
    if needs_linkedin and not state.exists():
        warn(NO_LINKEDIN)

    async with contextlib.AsyncExitStack() as stack:
        page = (
            await stack.enter_async_context(open_session(state))
            if needs_linkedin and state.exists()
            else None
        )
        client = await stack.enter_async_context(httpx.AsyncClient(follow_redirects=True, timeout=20))

        def appliers(which: Route, job: Job, app: Application) -> Applier | None:
            path = finished_cover(app.cover_path)
            cover = path.with_suffix(".txt") if path else None
            letter = cover.read_text(encoding="utf-8") if cover and cover.is_file() else ""
            if which == Route.EMAIL:
                return EmailApplier(material.profile)
            if which == Route.EASY_APPLY and page is not None:
                shots = settings.data.traces / str(app.id)
                return EasyApplyApplier(page, answerer.for_job(job, letter), manual=manual, shots=shots)
            if which == Route.AGENT:
                return AgentApplier(
                    llm,
                    material.profile,
                    book,
                    plugins=plugins,
                    profile_dir=settings.data.profiles / "agent",
                    traces=settings.data.traces,
                    max_steps=settings.submit.agent_max_steps,
                    cover_text=letter,
                )
            return None

        async def check(url: str) -> Liveness:
            return await liveness(url, client)

        run_apply = apply if hold is None else partial(fill, hold=hold)
        return await run_apply(
            conn,
            appliers,
            approve,
            check=check,
            submit=settings.submit,
            dry_run=dry_run,
            limit=limit,
            only=only,
            need_letter=need_letter,
        )
