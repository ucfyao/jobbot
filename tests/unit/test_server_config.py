from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner

from jobbot.cli import app as cli
from jobbot.server import app as server
from jobbot.server.config import ConfigDir
from jobbot.settings import load_settings


@pytest.fixture
def client(config_dir: Path) -> Iterator[TestClient]:
    assert CliRunner().invoke(cli, ["init"]).exit_code == 0
    with TestClient(server.create_app(load_settings(), None)) as test_client:
        yield test_client


def test_the_view_lists_files_and_the_values_in_effect(client: TestClient) -> None:
    view = client.get("/api/config").json()
    names = [f["name"] for f in view["files"]]
    assert {"settings.yaml", "employers.yaml", "profile.yaml", "answers.yaml", "preferences.md"} <= set(names)
    assert any(name.startswith("masters/") for name in names)
    assert view["settings"]["gate"]["match_threshold"] == 70
    assert view["settings"]["search"]["queries"][0]["keywords"] == "Software Engineer"
    assert view["employers"] is not None


def test_a_form_section_is_saved_in_place_and_applies_at_once(client: TestClient, config_dir: Path) -> None:
    models = client.get("/api/config").json()["settings"]["models"]
    models["score_jobs"]["calls_a_day"] = 5
    saved = client.patch("/api/config/values", json={"name": "settings.yaml", "values": {"models": models}})
    assert saved.status_code == 200, saved.text
    text = (config_dir / "settings.yaml").read_text()
    assert "score_jobs: {calls_a_day: 5}" in text
    assert "# Filters applied to every posting found" in text  # comments elsewhere stay
    assert (config_dir / "settings.yaml.bak").is_file()
    assert client.get("/api/status").json()["caps"]["score_jobs"] == 5  # the running server uses it


def test_values_saved_together_are_one_write(client: TestClient, config_dir: Path) -> None:
    path = config_dir / "settings.yaml"
    before = path.read_text()
    body = {
        "name": "settings.yaml",
        "values": {"models.score_jobs.calls_a_day": 5, "gate.match_threshold": 60},
    }
    assert client.patch("/api/config/values", json=body).status_code == 200
    settings = load_settings(config_dir)
    assert settings.daily_calls["score_jobs"] == 5 and settings.gate.match_threshold == 60
    assert (config_dir / "settings.yaml.bak").read_text() == before  # the file as it was before this save

    # One bad value and nothing is written.
    saved = path.read_text()
    body = {
        "name": "settings.yaml",
        "values": {"models.score_jobs.calls_a_day": 7, "gate.match_threshold": 150},
    }
    refused = client.patch("/api/config/values", json=body)
    assert refused.status_code == 422
    assert refused.json()["detail"]["errors"][0]["loc"] == "gate.match_threshold"
    assert path.read_text() == saved


def test_the_profile_is_a_form_too(client: TestClient, config_dir: Path) -> None:
    assert client.get("/api/config").json()["profile"]["first_name"] == "Alex"
    values = {"first_name": "Sam", "last_name": "Lee", "city": "Hull"}
    saved = client.patch("/api/config/values", json={"name": "profile.yaml", "values": values})
    assert saved.status_code == 200, saved.text
    text = (config_dir / "profile.yaml").read_text()
    assert 'first_name: "Sam"' in text and 'last_name: "Lee"' in text and 'city: "Hull"' in text
    assert "# Who you are, for tests" in text  # comments stay
    assert client.get("/api/config").json()["profile"]["first_name"] == "Sam"


def test_editing_one_item_of_a_list_changes_only_its_field(client: TestClient, config_dir: Path) -> None:
    search = client.get("/api/config").json()["settings"]["search"]
    search["queries"][-1]["keywords"] = "ML Engineer"
    section = {"name": "settings.yaml", "values": {"search": search}}
    saved = client.patch("/api/config/values", json=section)
    assert saved.status_code == 200, saved.text
    text = (config_dir / "settings.yaml").read_text()
    assert "ML Engineer" in text
    # The other values keep their quotes.
    assert 'keywords: "Software Engineer"' in text and 'country: "Australia"' in text
    assert "remote_ok" not in text and "city: ''" not in text  # defaults the file leaves out stay out


def test_an_invalid_value_is_refused_with_its_field(client: TestClient, config_dir: Path) -> None:
    before = (config_dir / "settings.yaml").read_text()
    gate = client.get("/api/config").json()["settings"]["gate"]
    gate["match_threshold"] = 150
    refused = client.patch("/api/config/values", json={"name": "settings.yaml", "values": {"gate": gate}})
    assert refused.status_code == 422
    assert refused.json()["detail"]["errors"][0]["loc"] == "gate.match_threshold"
    assert (config_dir / "settings.yaml").read_text() == before


def test_files_are_checked_before_they_are_written(client: TestClient, config_dir: Path) -> None:
    broken = client.put("/api/config/file", json={"name": "employers.yaml", "text": "lever: [palantir\n"})
    assert broken.status_code == 422 and broken.json()["detail"]["errors"][0]["line"] is not None
    ok = client.put("/api/config/file", json={"name": "employers.yaml", "text": "lever: [palantir]\n"})
    assert ok.status_code == 200
    assert client.get("/api/config").json()["employers"]["lever"] == [{"slug": "palantir", "name": ""}]
    new = client.put("/api/config/file", json={"name": "masters/go.md", "text": "# Go master\n"})
    assert new.status_code == 200 and (config_dir / "masters" / "go.md").is_file()
    assert client.get("/api/config/file", params={"name": "masters/go.md"}).json()["text"] == "# Go master\n"


def test_only_config_files_and_form_values_can_be_changed(client: TestClient) -> None:
    assert client.get("/api/config/file", params={"name": "../data/jobbot.db"}).status_code == 404
    assert client.put("/api/config/file", json={"name": "masters/../x.md", "text": ""}).status_code == 404
    send = {"name": "settings.yaml", "values": {"submit": {"auto_submit": True}}}
    # of `submit`, only single named keys
    assert client.patch("/api/config/values", json=send).status_code == 404
    refused = {"data_dir": 404, "notify.command": 404, "server.port": 404}
    refused |= {"gate.typo": 422, "gate.a.b": 422, "models.scoring.model": 422}  # names jobbot does not know
    for path, code in refused.items():
        body = {"name": "settings.yaml", "values": {path: "x"}}
        assert client.patch("/api/config/values", json=body).status_code == code, path


def test_a_value_is_set_alone_and_leaves_edits_made_since(client: TestClient, config_dir: Path) -> None:
    path = config_dir / "settings.yaml"

    def save(values: dict) -> int:
        return client.patch(
            "/api/config/values", json={"name": "settings.yaml", "values": values, "confirmed": True}
        ).status_code

    client.get("/api/config")  # a form opens, then the file is edited by hand
    path.write_text(path.read_text().replace("max_drafts_per_run: 15", "max_drafts_per_run: 7  # mine"))
    assert save({"gate.match_threshold": 73, "submit.auto_submit": True}) == 200
    settings = load_settings(config_dir)
    assert (settings.gate.match_threshold, settings.gate.max_drafts_per_run) == (73, 7)
    assert settings.submit.auto_submit and settings.submit.auto_min_score == 85
    assert "# mine" in path.read_text()

    assert save({"models.answer_questions.model": "opus", "models.score_jobs.model": None}) == 200
    models = load_settings(config_dir).models
    assert models["answer_questions"].model == "opus" and models["score_jobs"].model is None
    assert models["tailor_cvs"].model == "opus"
    assert save({"models.score_jobs.calls_a_day": 9}) == 200
    caps = load_settings(config_dir).daily_calls
    assert caps["score_jobs"] == 9 and caps["tailor_cvs"] == 20
    assert save({"gate.match_threshold": 60, "submit.max_per_run": 0}) == 422  # one bad value: none is saved
    assert load_settings(config_dir).gate.match_threshold == 73


def test_saving_unchanged_forms_leaves_the_files_as_they_are(client: TestClient, config_dir: Path) -> None:
    view = client.get("/api/config").json()
    names = ("settings.yaml", "employers.yaml")
    before = {name: (config_dir / name).read_text() for name in names}
    for key in ("search", "gate", "draft", "providers", "models", "track"):
        body = {"name": "settings.yaml", "values": {key: view["settings"][key]}}
        assert client.patch("/api/config/values", json=body).status_code == 200
    for key in ("greenhouse", "lever", "ashby", "workday", "career_pages"):
        body = {"name": "employers.yaml", "values": {key: view["employers"][key]}}
        assert client.patch("/api/config/values", json=body).status_code == 200
    assert {name: (config_dir / name).read_text() for name in before} == before


def test_a_call_can_go_back_to_the_default_model(client: TestClient, config_dir: Path) -> None:
    """Also Tailor CVs, which is shipped with a model of its own, in a file that does not name it."""
    path = config_dir / "settings.yaml"
    path.write_text("gate:\n  match_threshold: 70\n")
    assert load_settings(config_dir).models["tailor_cvs"].model == "opus"
    values = {"models.tailor_cvs.provider": None, "models.tailor_cvs.model": None}
    body = {"name": "settings.yaml", "values": values}
    assert client.patch("/api/config/values", json=body).status_code == 200
    kept = load_settings(config_dir).models["tailor_cvs"]
    assert (kept.provider, kept.model, kept.calls_a_day) == (None, None, 50)


def test_one_step_can_be_set_in_a_file_that_names_none(client: TestClient, config_dir: Path) -> None:
    path = config_dir / "settings.yaml"
    path.write_text("gate:\n  match_threshold: 70\n")  # no models section: the default caps apply
    body = {"name": "settings.yaml", "values": {"models.score_jobs.calls_a_day": 40}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    caps = load_settings(config_dir).daily_calls
    assert caps["score_jobs"] == 40 and caps["tailor_cvs"] == 50
    assert "tailor_cvs" not in path.read_text()  # what stays at its default is not written


def test_an_unknown_name_is_reported_with_where_it_is(client: TestClient, config_dir: Path) -> None:
    path = config_dir / "profile.yaml"
    path.write_text(path.read_text() + "personal:\n  email: a@b.c\n")
    problems = client.get("/api/config/file", params={"name": "profile.yaml"}).json()["problems"]
    assert problems[0]["loc"] == "personal" and "does not know this name" in problems[0]["message"]
    assert client.get("/api/config").json()["profile"] is None


def test_config_check_reports_what_would_not_load(config_dir: Path) -> None:
    runner = CliRunner()
    assert runner.invoke(cli, ["init"]).exit_code == 0
    ok = runner.invoke(cli, ["config", "check"])
    assert ok.exit_code == 0 and "config ok" in ok.output
    (config_dir / "settings.yaml").write_text("gate:\n  match_threshold: 150\n")
    plugins = config_dir / "plugins"
    plugins.mkdir()
    (plugins / "acme.md").write_text("no front matter\n")
    bad = runner.invoke(cli, ["config", "check"])
    assert bad.exit_code == 1
    assert "gate.match_threshold" in bad.output and "plugin acme" in bad.output


def test_a_master_cv_is_deleted_unless_it_is_needed(client: TestClient, config_dir: Path) -> None:
    def delete(name: str) -> int:
        return client.delete("/api/config/file", params={"name": name}).status_code

    masters = config_dir / "masters"
    client.put("/api/config/file", json={"name": "masters/go.md", "text": "# Go\n"})
    assert delete("masters/go.md") == 204
    assert not (masters / "go.md").exists() and (masters / "go.md.bak").read_text() == "# Go\n"
    assert (
        delete("masters/go.md") == 404 and delete("profile.yaml") == 404 and delete("masters/../x.md") == 404
    )

    left = sorted(masters.glob("*.md"))
    codes = [delete(f"masters/{path.name}") for path in left]
    assert codes == [204] * (len(left) - 1) + [409]  # tailoring needs one


@pytest.mark.parametrize("answer", ["yes", "no", "Yes", "on", "2026-12-21", "90000", "null"])
def test_a_text_that_yaml_reads_as_something_else_stays_text(client: TestClient, answer: str) -> None:
    values = {"needs_sponsorship": answer, "notice_period": answer}
    saved = client.patch("/api/config/values", json={"name": "profile.yaml", "values": values})
    assert saved.status_code == 200, saved.text
    profile = client.get("/api/config").json()["profile"]
    assert profile["needs_sponsorship"] == answer and profile["notice_period"] == answer


def test_a_search_with_its_own_city_is_added_without_rewriting_the_file(
    client: TestClient, config_dir: Path
) -> None:
    queries = client.get("/api/config").json()["settings"]["search"]["queries"]
    added = {
        "keywords": "Data Engineer",
        "city": "Melbourne",
        "remote_ok": True,
        "enabled": True,
        "master": "",
    }
    body = {"name": "settings.yaml", "values": {"search.queries": [*queries, added]}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    text = (config_dir / "settings.yaml").read_text()
    assert 'keywords: "Software Engineer"' in text and 'country: "Australia"' in text  # quotes stay
    assert "# Filters applied to every posting found" in text  # comments stay
    assert "city: Melbourne" in text


def test_fixed_answers_are_a_form_and_keep_the_file_comments(client: TestClient, config_dir: Path) -> None:
    view = client.get("/api/config").json()
    rules = view["answers"]["answers"]
    assert rules and set(rules[0]) == {"match", "answer"}
    path = config_dir / "answers.yaml"
    path.write_text("# my own note\n" + path.read_text())
    new = [{"match": ["notice period"], "answer": "1 month"}]
    saved = client.patch("/api/config/values", json={"name": "answers.yaml", "values": {"answers": new}})
    assert saved.status_code == 200, saved.text
    text = path.read_text()
    assert "# my own note" in text and "1 month" in text
    assert client.get("/api/config").json()["answers"]["answers"] == new


def test_the_config_says_whether_indeed_works_in_the_country(client: TestClient, config_dir: Path) -> None:
    assert client.get("/api/config").json()["indeed_available"] is True  # the fixture searches in Australia
    path = config_dir / "settings.yaml"
    path.write_text(path.read_text().replace('country: "Australia"', 'country: "Narnia"'))
    assert client.get("/api/config").json()["indeed_available"] is False


def test_a_fixed_answer_without_keywords_is_refused(client: TestClient) -> None:
    bad = [{"match": [" "], "answer": "Yes"}]
    refused = client.patch("/api/config/values", json={"name": "answers.yaml", "values": {"answers": bad}})
    assert refused.status_code == 422
    assert "at least one keyword" in refused.text


def test_a_search_that_names_a_missing_cv_is_reported(client: TestClient, config_dir: Path) -> None:
    query = {"keywords": "Data Engineer", "master": "gone"}
    saved = client.patch(
        "/api/config/values", json={"name": "settings.yaml", "values": {"search.queries": [query]}}
    )
    assert saved.status_code == 200, saved.text
    assert ConfigDir(config_dir).review().searches == [
        "the search 'Data Engineer' uses the CV 'gone', which is not there: the default one is used"
    ]


def test_a_refused_value_is_explained_in_plain_words(client: TestClient) -> None:
    body = {"name": "profile.yaml", "values": {"phone": "call me"}}
    errors = client.patch("/api/config/values", json=body).json()["detail"]["errors"]
    assert errors[0]["message"] == "a phone number holds digits, spaces, dashes and brackets only"


def test_a_file_that_does_not_load_is_read_with_what_is_wrong(client: TestClient, config_dir: Path) -> None:
    def problems(name: str) -> list[dict]:
        return client.get("/api/config/file", params={"name": name}).json()["problems"]

    assert problems("profile.yaml") == [] and problems("preferences.md") == []
    path = config_dir / "employers.yaml"
    path.write_text("# mine\nlever: [palantir\n")
    assert problems("employers.yaml")[0]["line"] is not None
    path = config_dir / "settings.yaml"
    path.write_text(path.read_text().replace("match_threshold: 70", "match_threshold: 700"))
    assert [p["loc"] for p in problems("settings.yaml")] == ["gate.match_threshold"]


def test_a_problem_names_its_line(client: TestClient, config_dir: Path) -> None:
    path = config_dir / "settings.yaml"
    path.write_text("search:\n  queries:\n    - keywords: a\n    - keywords: b\n      town: York\n")
    problems = client.get("/api/config/file", params={"name": "settings.yaml"}).json()["problems"]
    assert [(p["loc"], p["line"]) for p in problems] == [("search.queries.1.town", 5)]
    assert (
        client.get("/api/config").json()["problems"][0].startswith("settings.yaml: line 5 search.queries.1")
    )


def test_sending_without_asking_is_confirmed_in_a_form_and_in_the_text(
    client: TestClient, config_dir: Path
) -> None:
    path = config_dir / "settings.yaml"

    def save(values: dict, **more: bool) -> tuple[int, str]:
        body = {"name": "settings.yaml", "values": values, **more}
        got = client.patch("/api/config/values", json=body)
        return got.status_code, got.json().get("detail", {}).get("confirm", {}).get("action", "")

    ask = (409, "Auto-submit")
    assert save({"submit.auto_submit": True}) == ask
    assert not load_settings(config_dir).submit.auto_submit  # nothing was written
    text = path.read_text().replace("auto_submit: false", "auto_submit: true")
    whole = {"name": "settings.yaml", "text": text}
    assert client.put("/api/config/file", json=whole).status_code == 409
    assert client.put("/api/config/file", json={**whole, "confirmed": True}).status_code == 200
    # On already: only a lower score sends more than before.
    assert save({"submit.auto_min_score": 90})[0] == 200
    assert save({"submit.auto_min_score": 80}) == ask
    assert save({"gate.match_threshold": 60})[0] == 200
    assert save({"submit.auto_submit": False})[0] == 200


def test_the_password_for_job_sites_is_changed_only_once_confirmed(client: TestClient) -> None:
    def save(password: str, **more: bool) -> int:
        body = {"name": "answers.yaml", "values": {"account_password": password}, **more}
        return client.patch("/api/config/values", json=body).status_code

    assert save("made-up-1") == 200  # the first one takes nothing away
    assert save("made-up-2") == 409 and save("") == 409
    assert save("made-up-2", confirmed=True) == 200


def test_a_save_is_taken_back_whole_unless_the_file_was_changed_since(
    client: TestClient, config_dir: Path
) -> None:
    path = config_dir / "settings.yaml"
    before = path.read_text()

    def undo(name: str = "settings.yaml") -> int:
        return client.post("/api/config/undo", json={"name": name}).status_code

    assert undo() == 409  # nothing was saved yet
    body = {"name": "settings.yaml", "values": {"search.queries": []}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    after = path.read_text()
    assert undo() == 200 and path.read_text() == before  # the searches are back with their quotes
    assert undo() == 200 and path.read_text() == after  # and the undo can be undone
    path.write_text(after + "# by hand\n")
    assert undo() == 409 and path.read_text().endswith("# by hand\n")
    assert undo("../x") == 409


def test_an_added_answer_is_written_like_the_others(client: TestClient, config_dir: Path) -> None:
    rules = [
        *client.get("/api/config").json()["answers"]["answers"],
        {"match": ["first aid"], "answer": "No"},
    ]
    body = {"name": "answers.yaml", "values": {"answers": rules}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    assert '- match: ["first aid"]\n' in (config_dir / "answers.yaml").read_text()
