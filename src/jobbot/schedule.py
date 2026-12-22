"""`jobbot schedule`: run `jobbot run` every day, through launchd on macOS.

Two macOS traps, both handled here:
- launchd's PATH is /usr/bin:/bin, so claude, codex and node are not found: the PATH of the shell that
  installs the schedule is written into the job.
- TCC guards ~/Desktop, ~/Documents and ~/Downloads, and launchd cannot start a program kept there.
  The job therefore starts the real Python interpreter (uv keeps it outside the project) with the
  project's packages on PYTHONPATH, and logs to ~/Library/Logs/jobbot. When the project, config or data
  is in a guarded folder, that interpreter needs Full Disk Access, which only the person can grant.
Elsewhere jobbot does not install it: it prints a crontab line (Linux) or a PowerShell command that
registers a Task Scheduler task (Windows), for the person to run once.
"""

from __future__ import annotations

import os
import plistlib
import subprocess
import sys
import sysconfig
from dataclasses import dataclass
from pathlib import Path

from jobbot import paths

LABEL = "com.jobbot.run"
TASK = "jobbot"  # the Task Scheduler task on Windows
GUARDED = ("Desktop", "Documents", "Downloads")


@dataclass(frozen=True)
class Job:
    python: Path
    pythonpath: list[Path]
    arguments: list[str]  # after `python -m jobbot`
    hour: int
    minute: int
    env: dict[str, str]
    logs: Path


def job_for(stages: list[str], hour: int, minute: int, data_dir: Path) -> Job:
    """The job for this installation: its interpreter, packages, config and data, and the shell's PATH."""
    source = Path(paths.__file__).resolve().parents[1]  # src/, holding the jobbot package
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "JOBBOT_CONFIG_DIR": str(paths.config_dir().resolve()),
        "JOBBOT_DATA_DIR": str(data_dir.expanduser().resolve()),
        "PYTHONUNBUFFERED": "1",  # launchd logs are files: write them as the run goes
        "JOBBOT_TRIGGER": "schedule",  # its runs show as scheduled in the history
    }
    return Job(
        python=Path(sys.executable).resolve(),
        pythonpath=[source, Path(sysconfig.get_paths()["purelib"])],
        arguments=["run", *stages],
        hour=hour,
        minute=minute,
        env=env,
        logs=data_dir.expanduser().resolve() / "logs"
        if sys.platform == "win32"
        else Path.home() / "Library" / "Logs" / "jobbot",
    )


def plist(job: Job) -> bytes:
    env = job.env | {"PYTHONPATH": os.pathsep.join(str(p) for p in job.pythonpath)}
    return plistlib.dumps(
        {
            "Label": LABEL,
            "ProgramArguments": [str(job.python), "-m", "jobbot", *job.arguments],
            "EnvironmentVariables": env,
            "StartCalendarInterval": {"Hour": job.hour, "Minute": job.minute},
            "WorkingDirectory": str(Path.home()),
            "StandardOutPath": str(job.logs / "run.log"),
            "StandardErrorPath": str(job.logs / "run.err.log"),
            "RunAtLoad": False,
        }
    )


def guarded(job: Job) -> list[Path]:
    """The places the job reads or writes that macOS TCC guards."""
    home = Path.home()
    places = [*job.pythonpath, Path(job.env["JOBBOT_CONFIG_DIR"]), Path(job.env["JOBBOT_DATA_DIR"])]
    roots = [home / name for name in GUARDED]
    return [place for place in places if any(place == root or root in place.parents for root in roots)]


def cron_line(job: Job) -> str:
    env = " ".join(f"{key}={value}" for key, value in job.env.items() if key != "PYTHONUNBUFFERED")
    command = f"{sys.executable} -m jobbot {' '.join(job.arguments)}"
    return f"{job.minute} {job.hour} * * * {env} {command} >> {job.logs / 'run.log'} 2>&1"


def task_command(job: Job) -> str:
    """A PowerShell command that registers the daily Task Scheduler task (Windows).

    The task runs with the person's own environment, so their PATH (claude, codex, node) is there: only
    jobbot's own variables are set, by cmd, before the run."""
    sets = " && ".join(
        f'set "{key}={value}"' for key, value in job.env.items() if key not in ("PATH", "PYTHONUNBUFFERED")
    )
    run = f'"{job.python}" -m jobbot {" ".join(job.arguments)} >> "{job.logs / "run.log"}" 2>&1'
    argument = f"/c {sets} && {run}".replace("'", "''")  # inside a single-quoted PowerShell string
    return (
        f"New-Item -ItemType Directory -Force '{str(job.logs).replace(chr(39), chr(39) * 2)}' | Out-Null; "
        f"Register-ScheduledTask -TaskName {TASK} -Force "
        f"-Trigger (New-ScheduledTaskTrigger -Daily -At {job.hour:02d}:{job.minute:02d}) "
        f"-Action (New-ScheduledTaskAction -Execute 'cmd.exe' -Argument '{argument}')"
    )


REMOVE_TASK = f"Unregister-ScheduledTask -TaskName {TASK} -Confirm:$false"


def by_hand(job: Job) -> tuple[str, str]:
    """Off macOS: what the person runs once to schedule the job, and how to say it."""
    if sys.platform == "win32":
        return "Run this once in PowerShell", task_command(job)
    return "Add this line with crontab -e", cron_line(job)


def agent_file() -> Path:
    return Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"


def _launchctl(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(["launchctl", *args], capture_output=True, text=True, check=False)


def install(job: Job) -> Path:
    target = agent_file()
    job.logs.mkdir(parents=True, exist_ok=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(plist(job))
    domain = f"gui/{os.getuid()}"
    _launchctl("bootout", f"{domain}/{LABEL}")
    done = _launchctl("bootstrap", domain, str(target))
    if done.returncode:
        raise RuntimeError(f"launchctl bootstrap failed: {done.stderr.strip()}")
    return target


def remove() -> bool:
    target = agent_file()
    _launchctl("bootout", f"gui/{os.getuid()}/{LABEL}")
    if target.exists():
        target.unlink()
        return True
    return False


@dataclass(frozen=True)
class Installed:
    hour: int
    minute: int
    stages: list[str]
    state: str  # from launchctl, e.g. "state = not running"
    last_exit: str  # e.g. "last exit code = 0"


def installed() -> Installed | None:
    """The job launchd has loaded, read back from its plist; None when it is not scheduled."""
    done = _launchctl("print", f"gui/{os.getuid()}/{LABEL}")
    target = agent_file()
    if done.returncode or not target.is_file():
        return None
    data = plistlib.loads(target.read_bytes())
    lines = [line.strip() for line in done.stdout.splitlines()]
    interval = data.get("StartCalendarInterval") or {}
    arguments = list(data.get("ProgramArguments") or [])
    stages = arguments[arguments.index("run") + 1 :] if "run" in arguments else []
    return Installed(
        hour=int(interval.get("Hour", 0)),
        minute=int(interval.get("Minute", 0)),
        stages=stages,
        state=next((line for line in lines if line.startswith("state =")), ""),
        last_exit=next((line for line in lines if "last exit code" in line), ""),
    )


def status() -> str:
    job = installed()
    if job is None:
        return "not scheduled"
    return f"scheduled ({agent_file()}); {job.state}; {job.last_exit}".rstrip("; ")
