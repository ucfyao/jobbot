from __future__ import annotations

from pathlib import Path

import pytest

from jobbot.mcp.guard import Guard, allowed_hosts
from jobbot.mcp.plugins.loader import PluginError, guidance, load_plugins, parse_plugin, plugin_for
from jobbot.mcp.watchdog import Watch

GREENHOUSE = "https://boards.greenhouse.io/acme/jobs/1"


@pytest.mark.parametrize(
    ("words", "refused"),
    [
        ("Submit application", True),
        ("Submit", True),
        ("Send", True),
        ("Bewerbung senden", True),
        ("Invia candidatura", True),
        ("Sign in with Google", True),
        ("Continue with LinkedIn", True),
        ("Next", False),
        ("Save and Continue", False),
        ("Review", False),
        ("Sign in with email", False),
        ("Apply for this job", False),
        ("Attach", False),
    ],
)
def test_controls_the_agent_may_not_press(words: str, refused: bool) -> None:
    assert bool(Guard(hosts=[]).press_allowed(words)) is refused


def test_the_agent_stays_on_the_forms_site() -> None:
    guard = Guard(allowed_hosts(GREENHOUSE, ("greenhouse.io",)), blocked_sso=["accounts.google.com"])
    assert guard.hosts == ["boards.greenhouse.io", "greenhouse.io"]
    assert not guard.where_allowed("https://job-boards.greenhouse.io/acme/jobs/1")
    assert "not the form's site" in guard.where_allowed("https://www.google.com/search?q=acme")
    assert "third-party sign-in" in Guard(["google.com"], ["accounts.google.com"]).where_allowed(
        "https://accounts.google.com/o/oauth2"
    )
    assert not guard.where_allowed("about:blank")
    assert (
        allowed_hosts("https://acme.wd3.myworkdayjobs.com/en-US/careers/job/1")[1] == "wd3.myworkdayjobs.com"
    )


def test_uploads_and_steps(tmp_path: Path) -> None:
    cv = tmp_path / "cv.pdf"
    guard = Guard(hosts=[], uploads=[cv], max_steps=2)
    assert not guard.upload_allowed([str(cv)])
    assert "not one of this application's files" in guard.upload_allowed(["/etc/passwd"])
    assert not guard.step() and not guard.step()
    assert "step limit (2)" in guard.step()


def test_the_watch_warns_then_stops_a_loop() -> None:
    watch = Watch()
    for _ in range(3):
        watch.saw("browser_click", {"selector": "#x"}, "Clicked. Now at x")
    why, warning = watch.after()
    assert not why and "Do something else" in warning
    assert watch.after() == ("", "")  # warned once
    for _ in range(2):
        watch.saw("browser_click", {"selector": "#x"}, "Clicked. Now at x")
    why, _ = watch.after()
    assert "going round in circles" in why


def test_arrow_down_a_list_is_not_a_loop() -> None:
    watch = Watch()
    for row in range(8):
        watch.saw("browser_press_key", {"key": "ArrowDown"}, f"Pressed. row {row}")
    assert watch.after() == ("", "")


def test_bundled_plugins_load_and_match() -> None:
    plugins = load_plugins()
    names = {plugin.name for plugin in plugins}
    assert {"menus", "greenhouse", "lever", "ashby", "workday", "smartrecruiters"} <= names
    assert not {"gmail", "outlook"} & names  # the agent has no mailbox
    lever = plugin_for("https://jobs.lever.co/acme/123", plugins)
    assert (
        lever is not None
        and lever.form_url("https://jobs.lever.co/acme/123") == "https://jobs.lever.co/acme/123/apply"
    )
    text = guidance(GREENHOUSE, plugins)
    assert "#first_name" in text and "A field that makes you choose" in text  # site + menus
    assert all("browser_evaluate" not in plugin.instructions for plugin in plugins)
    assert guidance("https://careers.unknown.example/1", plugins).startswith("A field that makes you choose")


def test_own_plugins_win_and_bad_ones_are_named(tmp_path: Path) -> None:
    (tmp_path / "lever.md").write_text("---\nhosts: [jobs.lever.co]\n---\nOur own Lever notes.\n")
    lever = plugin_for("https://jobs.lever.co/acme/1", load_plugins(tmp_path))
    assert lever is not None and lever.instructions == "Our own Lever notes."
    with pytest.raises(PluginError, match="hosts"):
        parse_plugin("bad", "---\nname: bad\n---\nbody\n")
    with pytest.raises(PluginError, match="front matter"):
        parse_plugin("bad", "no front matter")
