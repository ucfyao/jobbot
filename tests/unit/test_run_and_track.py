from __future__ import annotations

import plistlib
import sqlite3
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from typer.testing import CliRunner

from jobbot import schedule
from jobbot.cli import app
from jobbot.db import repo
from jobbot.db.connect import connect
from jobbot.domain.ats import initial_ats
from jobbot.domain.models import Actor, Evaluation, GhostRisk, Platform, RawJob, Status
from jobbot.notify import brief, report_run, send
from jobbot.pipeline import progress
from jobbot.pipeline.runner import STAGE_ORDER, StageResult, UnknownStage, complete, resolve, run
from jobbot.pipeline.track import record, track
from jobbot.settings import DraftSettings, NotifySettings, Settings, TrackSettings

runner = CliRunner()
NOW = datetime(2026, 12, 19, 8, tzinfo=UTC)


def application(
    conn: sqlite3.Connection, n: int, *, platform: Platform = Platform.LINKEDIN, score: int = 80
) -> int:
    raw = RawJob.model_validate(
        {
            "source": platform.value,
            "source_id": str(n),
            "platform": platform,
            "url": f"https://example.com/{n}",
            "title": f"Engineer {n}",
            "company": f"Company {n}",
            "description": "Python.",
        }
    )
    job, _ = repo.add_discovered(conn, raw, ats=initial_ats(raw))
    repo.add_evaluation(
        conn,
        Evaluation(job_id=job.id, score=score, ghost_risk=GhostRisk.LOW, provider="fake", prompt_version="1"),
    )
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    return app.id


def sent(conn: sqlite3.Connection, n: int, days_ago: int, **kwargs: object) -> int:
    """An application sent `days_ago` days before NOW (by hand)."""
    app_id = application(conn, n, **kwargs)  # type: ignore[arg-type]
    for status in (Status.SCORED, Status.DRAFTED):
        repo.transition(conn, app_id, status, actor=Actor.SYSTEM)
    repo.update_application(conn, app_id, cv_path=Path("/tmp/cv.pdf"))
    for status in (Status.READY, Status.SUBMITTED):
        repo.transition(conn, app_id, status, actor=Actor.HUMAN)
    stamp = (NOW - timedelta(days=days_ago)).isoformat(timespec="seconds")
    conn.execute("UPDATE applications SET submitted_at = ? WHERE id = ?", (stamp, app_id))
    return app_id


def status(conn: sqlite3.Connection, app_id: int) -> Status:
    app = repo.get_application(conn, app_id)
    assert app is not None
    return app.status


# ── runner ───────────────────────────────────────────────────────────────────


def test_stages_run_in_pipeline_order() -> None:
    assert resolve(None) == ["find_jobs", "read_postings", "score_jobs", "tailor_cvs", "check_replies"]
    assert resolve(["tailor_cvs", "find_jobs"]) == ["find_jobs", "tailor_cvs"]
    # `all` never stands in for the person's review
    assert resolve(["all"]) == [
        "find_jobs",
        "read_postings",
        "score_jobs",
        "tailor_cvs",
        "write_cover_letters",
        "check_replies",
    ]
    assert resolve(["all", "approve_cvs"]) == list(STAGE_ORDER)
    with pytest.raises(UnknownStage, match="apply_to_jobs"):
        resolve(["apply_to_jobs"])


def test_a_step_brings_what_it_needs_to_be_run_alone() -> None:
    on, off = Settings(), Settings(draft=DraftSettings(cover_on_ready=False))
    assert complete(["score_jobs"], on) == ["read_postings", "score_jobs"]
    assert complete(["tailor_cvs"], on) == ["tailor_cvs", "write_cover_letters"]
    assert complete(["check_replies", "apply_to_jobs"], on) == [
        "write_cover_letters",
        "apply_to_jobs",
        "check_replies",
    ]
    assert complete(["apply_to_jobs"], on, letters=False) == ["apply_to_jobs"]
    assert complete(["tailor_cvs", "apply_to_jobs"], off) == ["tailor_cvs", "apply_to_jobs"]
    no_calls = Settings.model_validate({"models": {"write_cover_letters": {"calls_a_day": 0}}})
    assert complete(["tailor_cvs", "apply_to_jobs"], no_calls) == [
        "tailor_cvs",
        "apply_to_jobs",
    ]  # a letter would never be written
    assert complete(["write_cover_letters"], off) == ["write_cover_letters"]  # asked for by name
    assert complete(["find_jobs", "check_replies"], on) == ["find_jobs", "check_replies"]


async def test_a_stage_at_its_cap_stops_alone_and_a_failure_does_not_stop_the_run() -> None:
    ran: list[str] = []

    def stage(name: str, **result: object):  # noqa: ANN202
        async def go() -> StageResult:
            ran.append(name)
            if name == "read_postings":
                raise RuntimeError("browser crashed")
            return StageResult(name, "ok", **result)  # type: ignore[arg-type]

        return go

    stages = {str(name): stage(name) for name in STAGE_ORDER}
    stages["score_jobs"] = stage("score_jobs", stopped="daily cap of 10 calls reached")
    stages["write_cover_letters"] = stage("write_cover_letters", stopped="daily cap of 3 calls reached")
    report = await run(list(STAGE_ORDER), stages)
    assert ran == list(STAGE_ORDER)  # draft still runs on its own cap
    assert report.stopped == (
        "Score jobs: daily cap of 10 calls reached; Write cover letters: daily cap of 3 calls reached"
    )
    lines = report.lines()
    assert lines[1] == "Read postings: failed — 1 errors" and lines[3] == "Tailor CVs: ok"


# ── track ────────────────────────────────────────────────────────────────────


def test_silent_applications_are_followed_up_then_ghosted(conn: sqlite3.Connection) -> None:
    fresh, due, silent = sent(conn, 1, 3), sent(conn, 2, 15), sent(conn, 3, 22)
    report = track(conn, TrackSettings(), now=NOW)
    assert [item.application_id for item in report.follow_ups] == [due] and report.follow_ups[0].days == 15
    assert report.ghosted == 1 and status(conn, silent) == Status.GHOSTED
    assert status(conn, fresh) == Status.SUBMITTED


def test_the_person_records_news(conn: sqlite3.Connection) -> None:
    app_id = sent(conn, 1, 2)
    assert record(conn, app_id, "interview", note="phone screen Tue") == Status.INTERVIEW
    app = repo.get_application(conn, app_id)
    assert app is not None and app.outcome == "interview"
    assert repo.events_for(conn, app_id)[-1].note == "phone screen Tue"


# ── brief and channels ───────────────────────────────────────────────────────


def test_brief_lists_what_waits_and_is_sent_to_every_channel(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = application(conn, 1)
    repo.transition(conn, app_id, Status.SCORED, actor=Actor.SYSTEM)
    due = sent(conn, 2, 15)
    report = track(conn, TrackSettings(), now=NOW)
    out = tmp_path / "from-command.md"
    keep = f"import sys, pathlib; pathlib.Path({str(out)!r}).write_bytes(sys.stdin.buffer.read())"
    command = f'"{sys.executable}" -c "{keep}"'
    settings = Settings(
        notify=NotifySettings(brief_path=tmp_path / "notes/jb.md", command=command),
    )
    text, summary = brief(
        conn, settings, ["score: 1 scored"], report.follow_ups, stopped="score: limit", now=NOW
    )
    assert "## This run\n- score: 1 scored" in text and "**Stopped early:** score: limit" in text
    assert f"- {due} Company 2 — Engineer 2: applied 15 days ago" in text
    assert summary == "stopped early; 1 to follow up"
    assert "## Model calls today" not in text
    assert send(settings, text, summary) == []
    assert (tmp_path / "notes/jb.md").read_text(encoding="utf-8") == text and out.read_text(
        encoding="utf-8"
    ) == text


def test_reporting_a_run_writes_the_brief(conn: sqlite3.Connection, tmp_path: Path) -> None:
    settings = Settings()
    due = sent(conn, 2, 15)
    report = track(conn, TrackSettings(), now=NOW)
    summary, problems = report_run(conn, settings, ["track: 1 to follow up"], report.follow_ups, now=NOW)
    assert problems == [] and summary == "1 to follow up"
    text = (tmp_path / "data/brief.md").read_text(encoding="utf-8")
    assert "## This run\n- track: 1 to follow up" in text
    assert f"- {due} Company 2 — Engineer 2: applied 15 days ago" in text
    assert not (tmp_path / "data/last_run.json").exists()  # the run itself is in the runs table now


def test_brief_counts_model_calls_per_stage(conn: sqlite3.Connection, tmp_path: Path) -> None:
    day = NOW.astimezone().date().isoformat()
    repo.quota_add(conn, day, "score_jobs", "claude")
    repo.quota_add(conn, day, "score_jobs", "claude")
    repo.quota_add(conn, day, "tailor_cvs", "claude", limit_hit=True)
    text, _ = brief(conn, Settings(), now=NOW)
    assert "- Score jobs: 2/200\n- Tailor CVs: 1/50 (subscription limit hit)" in text


def test_a_failing_channel_is_reported_not_raised(tmp_path: Path) -> None:
    settings = Settings(notify=NotifySettings(command=f'"{sys.executable}" -c "raise SystemExit(3)"'))
    problems = send(settings, "# brief\n", "nothing")
    assert problems and "exited 3" in problems[0]
    assert (tmp_path / "data" / "brief.md").exists()


# ── schedule ─────────────────────────────────────────────────────────────────


@pytest.mark.skipif(sys.platform == "win32", reason="launchd is macOS")
def test_the_launchd_job_avoids_v1s_traps(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PATH", "/Users/me/.local/bin:/opt/homebrew/bin:/usr/bin:/bin")
    job = schedule.job_for(["find_jobs", "score_jobs"], 8, 30, tmp_path / "data")
    spec = plistlib.loads(schedule.plist(job))
    assert spec["ProgramArguments"][:3] == [str(Path(sys.executable).resolve()), "-m", "jobbot"]
    assert spec["ProgramArguments"][3:] == ["run", "find_jobs", "score_jobs"]
    assert ".venv" not in spec["ProgramArguments"][0]  # the real interpreter, not the project's link to it
    env = spec["EnvironmentVariables"]
    assert env["PATH"].startswith("/Users/me/.local/bin") and env["JOBBOT_DATA_DIR"] == str(
        (tmp_path / "data").resolve()
    )
    assert env["JOBBOT_TRIGGER"] == "schedule" and "JOBBOT_TRIGGER=schedule" in schedule.cron_line(job)
    assert "site-packages" in env["PYTHONPATH"]
    assert spec["StandardOutPath"].endswith("Library/Logs/jobbot/run.log")
    assert spec["StartCalendarInterval"] == {"Hour": 8, "Minute": 30}
    assert "30 8 * * *" in schedule.cron_line(job)


def test_on_windows_the_daily_run_is_a_task_to_register_once(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(schedule.sys, "platform", "win32")
    data = tmp_path / "it's data"
    job = schedule.job_for(["find_jobs"], 7, 5, data)
    how, command = schedule.by_hand(job)
    assert how == "Run this once in PowerShell"
    assert command.startswith("New-Item") and "Register-ScheduledTask -TaskName jobbot -Force" in command
    assert "New-ScheduledTaskTrigger -Daily -At 07:05" in command
    assert "-m jobbot run find_jobs" in command and 'set "JOBBOT_TRIGGER=schedule"' in command
    assert job.logs == data.resolve() / "logs" and str(job.logs / "run.log") in command.replace("''", "'")
    assert "it''s data" in command  # a quote in a path is doubled inside PowerShell's quotes
    assert 'set "PATH=' not in command  # the task has the person's own PATH


def test_guarded_folders_are_named(tmp_path: Path) -> None:
    job = schedule.job_for([], 8, 0, Path.home() / "Documents" / "jobbot-data")
    assert Path.home() / "Documents" / "jobbot-data" in schedule.guarded(job)


@pytest.mark.skipif(sys.platform == "win32", reason="launchd is macOS")
def test_install_writes_the_agent_and_loads_it(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HOME", str(tmp_path))
    calls: list[tuple[str, ...]] = []

    def launchctl(*args: str):  # noqa: ANN202
        calls.append(args)
        return type("Done", (), {"returncode": 0, "stderr": "", "stdout": ""})()

    monkeypatch.setattr(schedule, "_launchctl", launchctl)
    target = schedule.install(schedule.job_for([], 7, 0, tmp_path / "data"))
    assert target == tmp_path / "Library/LaunchAgents/com.jobbot.run.plist" and target.exists()
    assert calls[-1][0] == "bootstrap"
    assert schedule.remove() and not target.exists()


# ── CLI ──────────────────────────────────────────────────────────────────────


def test_run_track_and_stats_from_the_cli(config_dir: Path, tmp_path: Path) -> None:
    assert runner.invoke(app, ["init"]).exit_code == 0
    assert runner.invoke(app, ["run", "bogus"]).exit_code == 1
    result = runner.invoke(app, ["run", "check_replies"])
    assert result.exit_code == 0, result.output
    assert "Check replies       done: 0 to follow up, 0 without a reply" in result.output
    assert "nothing waiting" in result.output
    assert "# jobbot" in (tmp_path / "data" / "brief.md").read_text()
    conn = connect(tmp_path / "data" / "jobbot.db")
    [kept] = conn.execute("SELECT trigger, outcome, summary FROM runs").fetchall()
    assert tuple(kept) == ("cli", "ok", "nothing waiting")
    conn.close()
    conn = connect(tmp_path / "data" / "jobbot.db")
    app_id = sent(conn, 1, 1)
    conn.commit()
    conn.close()
    result = runner.invoke(app, ["track", "--replied", str(app_id)])
    assert result.exit_code == 0 and f"{app_id} -> replied" in result.output
    result = runner.invoke(app, ["track", "--interview", str(app_id), "--offer", "99999"])
    assert result.exit_code == 1  # one of them failed
    assert f"{app_id} -> interview" in result.output and "99999: no application with this id" in result.output
    result = runner.invoke(app, ["track", "--submitted", str(app_id)])
    assert result.exit_code == 1 and "cannot move interview -> submitted" in result.output
    result = runner.invoke(app, ["stats"])
    assert result.exit_code == 0, result.output
    assert "Applied" in result.output and "Answered" in result.output and "by source" in result.output
    assert runner.invoke(app, ["stats", "--by", "colour"]).exit_code != 0


def test_the_cli_prints_why_a_stage_failed(
    config_dir: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert runner.invoke(app, ["init"]).exit_code == 0

    async def boom() -> StageResult:
        raise RuntimeError("no network")

    monkeypatch.setattr("jobbot.pipeline.runner.build_stages", lambda settings, conn: {"check_replies": boom})
    result = runner.invoke(app, ["run", "check_replies"])
    assert "  ! RuntimeError: no network" in result.output
    conn = connect(tmp_path / "data" / "jobbot.db")
    assert conn.execute("SELECT outcome FROM runs").fetchone()[0] == "error"
    conn.close()


def test_skills_are_linked(config_dir: Path, tmp_path: Path) -> None:
    result = runner.invoke(app, ["install-skills", "--target", str(tmp_path / "skills")])
    assert result.exit_code == 0, result.output
    linked = sorted(p.name for p in (tmp_path / "skills").iterdir())
    assert linked == ["jobbot", "jobbot-add", "jobbot-facts", "jobbot-plugin"]
    assert all((tmp_path / "skills" / name / "SKILL.md").is_file() for name in linked)
    again = runner.invoke(app, ["install-skills", "--target", str(tmp_path / "skills")]).output
    assert "kept" in again or "copied" in again  # copied where links cannot be made (Windows)


def test_skills_are_copied_where_links_cannot_be_made(
    config_dir: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def refused(*_: object, **__: object) -> None:
        raise OSError("symbolic links need Developer Mode")

    monkeypatch.setattr(Path, "symlink_to", refused)
    target = tmp_path / "skills"
    (target / "mine").mkdir(parents=True)  # the person's own skill is never touched
    first = runner.invoke(app, ["install-skills", "--target", str(target)])
    assert first.exit_code == 0, first.output
    assert (target / "jobbot" / "SKILL.md").is_file() and not (target / "jobbot").is_symlink()
    (target / "jobbot" / "SKILL.md").write_text("stale")
    again = runner.invoke(app, ["install-skills", "--target", str(target)])
    said = [line.split()[0] for line in again.output.splitlines()]
    assert said == ["copied"] * 4  # copied again, so an update reaches them
    assert (target / "jobbot" / "SKILL.md").read_text() != "stale" and (target / "mine").is_dir()


async def test_the_runner_marks_each_stage_even_a_failing_one() -> None:
    async def ok() -> StageResult:
        return StageResult("find_jobs", "3 new")

    async def boom() -> StageResult:
        raise RuntimeError("no network")

    async def capped() -> StageResult:
        return StageResult("score_jobs", "1 scored", stopped="quota")

    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await run(
            ["find_jobs", "read_postings", "score_jobs"],
            {"find_jobs": ok, "read_postings": boom, "score_jobs": capped},
        )
    assert [(e.stage, e.kind, e.result, e.text) for e in seen] == [
        ("find_jobs", "start", "info", ""),
        ("find_jobs", "end", "ok", "3 new"),
        ("read_postings", "start", "info", ""),
        ("read_postings", "end", "error", "failed"),
        ("score_jobs", "start", "info", ""),
        ("score_jobs", "end", "warn", "1 scored"),
    ]
    assert seen[3].errors == ("RuntimeError: no network",) and seen[5].stopped == "quota"
