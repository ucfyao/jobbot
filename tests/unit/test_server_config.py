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
    assert view["employers"] is not None and view["sites"] is not None


def test_a_form_section_is_saved_in_place_and_applies_at_once(client: TestClient, config_dir: Path) -> None:
    quota = client.get("/api/config").json()["settings"]["quota"]
    quota["daily_calls"]["score"] = 5
    saved = client.patch("/api/config/values", json={"name": "settings.yaml", "values": {"quota": quota}})
    assert saved.status_code == 200, saved.text
    text = (config_dir / "settings.yaml").read_text()
    assert "score: 5" in text
    assert "# Filters applied to every posting found" in text  # comments elsewhere stay
    assert (config_dir / "settings.yaml.bak").is_file()
    assert client.get("/api/status").json()["caps"]["score"] == 5  # the running server uses it


def test_sections_saved_together_are_one_write(client: TestClient, config_dir: Path) -> None:
    path = config_dir / "settings.yaml"
    before = path.read_text()
    view = client.get("/api/config").json()["settings"]
    view["quota"]["daily_calls"]["score"] = 5
    view["gate"]["match_threshold"] = 60
    body = {"name": "settings.yaml", "values": {"quota": view["quota"], "gate": view["gate"]}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    settings = load_settings(config_dir)
    assert settings.quota.daily_calls["score"] == 5 and settings.gate.match_threshold == 60
    assert (config_dir / "settings.yaml.bak").read_text() == before  # the file as it was before this save

    # One bad section and nothing is written.
    saved = path.read_text()
    view["quota"]["daily_calls"]["score"] = 7
    view["gate"]["match_threshold"] = 150
    body = {"name": "settings.yaml", "values": {"quota": view["quota"], "gate": view["gate"]}}
    refused = client.patch("/api/config/values", json=body)
    assert refused.status_code == 422
    assert refused.json()["detail"]["errors"][0]["loc"] == "gate.match_threshold"
    assert path.read_text() == saved


def test_the_profile_is_a_form_too(client: TestClient, config_dir: Path) -> None:
    profile = client.get("/api/config").json()["profile"]
    assert profile["personal"]["first_name"] == "Alex"
    profile["personal"]["first_name"] = "Sam"
    profile["personal"]["last_name"] = "Lee"
    saved = client.patch(
        "/api/config/values", json={"name": "profile.yaml", "values": {"personal": profile["personal"]}}
    )
    assert saved.status_code == 200, saved.text
    level = {"name": "profile.yaml", "values": {"education_level": "Bachelor of Science"}}
    assert client.patch("/api/config/values", json=level).status_code == 200
    text = (config_dir / "profile.yaml").read_text()
    assert 'first_name: "Sam"' in text and 'last_name: "Lee"' in text and "Bachelor of Science" in text
    assert "# Who you are and what a tailored CV must keep." in text  # comments stay
    assert client.get("/api/config").json()["profile"]["personal"]["first_name"] == "Sam"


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
    assert "remote_ok" not in text and "where: null" not in text  # defaults the file leaves out stay out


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
    for path in ("submit.auto_require_no_risk_flags", "data_dir", "notify.command", "gate.typo", "gate.a.b"):
        body = {"name": "settings.yaml", "values": {path: "x"}}
        assert client.patch("/api/config/values", json=body).status_code == 404, path


def test_a_value_is_set_alone_and_leaves_edits_made_since(client: TestClient, config_dir: Path) -> None:
    path = config_dir / "settings.yaml"

    def save(values: dict) -> int:
        return client.patch(
            "/api/config/values", json={"name": "settings.yaml", "values": values}
        ).status_code

    client.get("/api/config")  # a form opens, then the file is edited by hand
    path.write_text(path.read_text().replace("max_drafts_per_run: 15", "max_drafts_per_run: 7  # mine"))
    assert save({"gate.match_threshold": 73, "submit.auto_submit": True}) == 200
    settings = load_settings(config_dir)
    assert (settings.gate.match_threshold, settings.gate.max_drafts_per_run) == (73, 7)
    assert settings.submit.auto_submit and settings.submit.auto_min_score == 85
    assert "# mine" in path.read_text()

    assert save({"providers.stages.answer.model": "opus", "providers.stages.score.model": None}) == 200
    stages = load_settings(config_dir).providers.stages
    assert stages["answer"].model == "opus" and stages["score"].model is None
    assert stages["draft"].model == "opus"
    assert save({"quota.daily_calls.score": 9}) == 200
    caps = load_settings(config_dir).quota.daily_calls
    assert caps["score"] == 9 and caps["draft"] == 20
    assert save({"gate.match_threshold": 60, "submit.max_per_run": 0}) == 422  # one bad value: none is saved
    assert load_settings(config_dir).gate.match_threshold == 73


def test_saving_unchanged_forms_leaves_the_files_as_they_are(client: TestClient, config_dir: Path) -> None:
    view = client.get("/api/config").json()
    names = ("settings.yaml", "employers.yaml", "sites.yaml")
    before = {name: (config_dir / name).read_text() for name in names}
    for key in ("search", "platforms", "gate", "draft", "providers", "quota", "track"):
        body = {"name": "settings.yaml", "values": {key: view["settings"][key]}}
        assert client.patch("/api/config/values", json=body).status_code == 200
    for key in ("greenhouse", "lever", "ashby", "workday", "career_pages"):
        body = {"name": "employers.yaml", "values": {key: view["employers"][key]}}
        assert client.patch("/api/config/values", json=body).status_code == 200
    assert {name: (config_dir / name).read_text() for name in before} == before


def test_a_partial_dict_is_never_written_where_it_would_replace_the_defaults(
    client: TestClient, config_dir: Path
) -> None:
    path = config_dir / "settings.yaml"
    path.write_text("gate:\n  match_threshold: 70\n")  # no quota section: the default caps apply
    quota = client.get("/api/config").json()["settings"]["quota"]
    quota["daily_calls"]["score"] = 40
    body = {"name": "settings.yaml", "values": {"quota": quota}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    caps = load_settings(config_dir).quota.daily_calls
    assert caps["score"] == 40 and caps["draft"] == 20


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
    client.patch(
        "/api/config/values", json={"name": "settings.yaml", "values": {"gate.baseline_master": "go"}}
    )
    assert delete("masters/go.md") == 409  # scoring compares jobs with it
    client.patch("/api/config/values", json={"name": "settings.yaml", "values": {"gate.baseline_master": ""}})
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
    values = {"work_authorization.sponsorship_needed": answer, "availability.salary": answer}
    saved = client.patch("/api/config/values", json={"name": "profile.yaml", "values": values})
    assert saved.status_code == 200, saved.text
    profile = client.get("/api/config").json()["profile"]
    assert profile["work_authorization"]["sponsorship_needed"] == answer
    assert profile["availability"]["salary"] == answer


def test_a_search_with_its_own_city_is_added_without_rewriting_the_file(
    client: TestClient, config_dir: Path
) -> None:
    queries = client.get("/api/config").json()["settings"]["search"]["queries"]
    added = {
        "keywords": "Data Engineer",
        "where": {"city": "Melbourne"},
        "remote_ok": True,
        "enabled": True,
        "master": "",
    }
    body = {"name": "settings.yaml", "values": {"search.queries": [*queries, added]}}
    assert client.patch("/api/config/values", json=body).status_code == 200
    text = (config_dir / "settings.yaml").read_text()
    assert 'keywords: "Software Engineer"' in text and 'country: "Australia"' in text  # quotes stay
    assert "# Filters applied to every posting found" in text  # comments stay
    assert "where:\n        city: Melbourne" in text and "region: ''" not in text


def test_fixed_answers_are_a_form_and_keep_the_file_comments(client: TestClient, config_dir: Path) -> None:
    view = client.get("/api/config").json()
    rules = view["answers"]["answers"]
    assert rules and set(rules[0]) == {"match", "answer"}  # `sensitive`, in older files, is ignored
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
    body = {"name": "profile.yaml", "values": {"personal.phone": "call me"}}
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
