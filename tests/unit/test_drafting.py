from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pytest

from jobbot.db import repo
from jobbot.domain.models import (
    Actor,
    CandidateProfile,
    Evaluation,
    GhostRisk,
    Platform,
    RawJob,
    Status,
)
from jobbot.facts.profile import Material, candidate_context, master_warnings
from jobbot.facts.resume import Entry, SkillRow, TailoredResume, assemble_resume_text
from jobbot.facts.validate import sanitize_text, validate_cover_letter, validate_resume
from jobbot.llm.cache import Cache
from jobbot.llm.client import LLM
from jobbot.llm.provider import ProviderError
from jobbot.pipeline import progress
from jobbot.pipeline.cover import cover, normalize_cover
from jobbot.pipeline.draft import (
    EDITED,
    NotEditable,
    draft,
    edit_cv,
    judge_notes,
    parse_judgement,
    redraft,
    tailor_prompt,
    tailor_resume,
)
from jobbot.pipeline.score import baseline, master_for, parse_assessment, score
from jobbot.render.pdf import build_resume_html, parse_entries, parse_resume
from jobbot.settings import DraftSettings, GateSettings, SearchQuery, Settings, SubmitSettings
from tests.fakes import FakeProvider

PROFILE = CandidateProfile.model_validate(
    {
        "first_name": "Alex",
        "last_name": "Example",
        "email": "alex@example.com",
        "city": "Sydney",
        "region": "NSW",
        "work_rights": "permanent resident",
    }
)
MASTER = (
    "# Alex Example\n\n## Work Experience\n### Engineer, Acme Pty Ltd\n- Built billing for 4,000 customers.\n"
)
MASTER += "\n## Skills\nPython, TypeScript\n\n## Education\nExample University"
MATERIAL = Material(
    PROFILE,
    {"fullstack": MASTER, "java": "# Alex Example\nJava work at Other Co. Python, TypeScript."},
    "Sydney only",
)


def resume(**changes: object) -> TailoredResume:
    data = TailoredResume(
        title="Backend Engineer",
        summary="Backend engineer who built billing in Python.",
        skills=[SkillRow(category="Languages", items="Python, TypeScript")],
        experience=[
            Entry(
                header="Engineer at Acme Pty Ltd", subtitle="Python | 2022 - now", bullets=["Built billing"]
            )
        ],
        projects=[Entry(header="Tutor - LLM assistant", bullets=["Shipped retrieval"])],
        education="Example University | Master of IT",
    )
    return data.model_copy(update=changes)


def make_llm(conn: sqlite3.Connection, tmp_path: Path, replies: list) -> tuple[LLM, FakeProvider]:
    claude = FakeProvider(replies)
    providers = {"claude": claude, "codex": FakeProvider()}
    llm = LLM(Settings(), conn, providers=providers, cache=Cache(tmp_path / "cache"))  # type: ignore[arg-type]
    return llm, claude


def add_job(
    conn: sqlite3.Connection, title: str, company: str, description: str = "Python APIs. " * 30
) -> int:
    raw = RawJob(
        source="indeed",
        source_id=title,
        platform=Platform.INDEED,
        url=f"https://indeed.example/{title}",
        title=title,
        company=company,
        description=description,
    )
    job, _ = repo.add_discovered(conn, raw)
    repo.mark_enriched(conn, job.id)
    app = repo.application_for_job(conn, job.id)
    assert app is not None
    return app.id


# ── validator ────────────────────────────────────────────────────────────────


def test_banned_words_warn_in_normal_mode_and_fail_in_strict() -> None:
    data = resume(summary="Passionate engineer with a robust record.")
    normal = validate_resume(data, "normal")
    assert normal.passed and normal.warnings == ["Banned words: passionate, robust"]
    assert not validate_resume(data, "strict").passed
    assert validate_resume(data, "lenient").warnings == []
    # The person's own wording is theirs: a master that says "robust" may keep it.
    own = validate_resume(data, master=MASTER + "\nA robust payments API.")
    assert own.warnings == ["Banned words: passionate"]


def test_fabricated_skills_and_self_talk_are_errors() -> None:
    data = resume(skills=[SkillRow(category="Frameworks", items="React, Django, Rails")])
    # Django is in the master, Rails is not
    assert validate_resume(data, master=MASTER + "\nDjango").errors == ["Fabricated skill: 'rails'"]
    assert validate_resume(resume(summary="Here is the revised resume.")).errors == [
        "LLM self-talk: 'here is the revised'"
    ]


def test_skills_added_for_the_job_are_flagged_not_rejected() -> None:
    data = resume(skills=[SkillRow(category="Cloud", items="python, Kubernetes (EKS), AWS RDS, Billing")])
    result = validate_resume(data, master=MASTER)
    # python (any case) and billing are in the master; the rest were added for the job
    assert result.passed
    assert result.warnings == ["Added for this job (not in your master CV): Kubernetes, EKS, AWS RDS"]
    assert validate_resume(resume(), master=MASTER).warnings == []


def test_a_skill_the_master_names_is_real() -> None:
    data = resume(skills=[SkillRow(category="Languages", items="Rust, Python")])
    assert validate_resume(data, master=MASTER + "\nRust").passed
    # "trust" is no Rust
    assert validate_resume(data, master=MASTER + "\nBuilt trust.").errors == ["Fabricated skill: 'rust'"]


def test_the_prompt_takes_the_skills_and_the_degree_from_the_resume() -> None:
    prompt = tailor_prompt([])
    assert "Every skill the base resume names" in prompt
    assert "- education: the degree and the school, as the base resume writes them" in prompt
    assert "- too long" in tailor_prompt(["too long"])


def test_cover_letter_checks() -> None:
    assert validate_cover_letter("Dear team,\n\nI built billing.").passed
    result = validate_cover_letter("Hello — I am excited to apply.")
    assert result.errors == ["Contains em dash or en dash.", "Must start with a greeting ('Dear ...')"]
    assert result.warnings == ["Banned words: i am excited"]
    servers = "Dear team,\n\nI built an agent platform on dedicated cloud servers."
    assert validate_cover_letter(servers).warnings == ["Banned words: dedicated"]
    assert validate_cover_letter(servers, master="- Agents on dedicated cloud servers").warnings == []
    assert sanitize_text("A — B “C”") == 'A, B "C"'


# ── profile and masters ──────────────────────────────────────────────────────


def test_masters_that_disagree_with_the_profile_are_reported() -> None:
    other = Material(PROFILE, {"fullstack": MASTER, "java": "# Sam Other\nJava work"})
    assert master_warnings(MATERIAL) == []
    assert master_warnings(other) == ["master 'java' does not hold the name 'Alex Example' from profile.yaml"]
    assert "work rights: permanent resident" in candidate_context(PROFILE)


# ── score (three-in-one) ─────────────────────────────────────────────────────


def test_assessment_lines_are_parsed_leniently() -> None:
    reply = "**MATCH:** 82|Python APIs fit\nMASTER: Java\nLEGIT: suspicious|no stack named"
    result = parse_assessment(reply, ["fullstack", "java"])
    assert (result.score, result.reason, result.master, result.legit) == (
        82,
        "Python APIs fit",
        "java",
        "suspicious",
    )
    fallback = parse_assessment("MATCH: 140\nMASTER: none", ["fullstack", "java"])
    assert (fallback.score, fallback.master, fallback.legit) == (100, "fullstack", "caution")


async def test_score_gates_weak_and_suspicious_jobs(conn: sqlite3.Connection, tmp_path: Path) -> None:
    strong = add_job(conn, "Backend Engineer", "Good Co")
    weak = add_job(conn, "Sales Lead", "Weak Co")
    shady = add_job(conn, "Engineer", "Shady Co")
    add_job(conn, "No JD", "Empty Co", description="")
    replies = [  # newest first: shady, weak, strong
        "MATCH: 90|fit\nMASTER: java\nLEGIT: suspicious|contradictions",
        "MATCH: 20|sales role\nMASTER: fullstack\nLEGIT: caution|thin",
        "MATCH: 85|strong fit\nMASTER: fullstack\nLEGIT: likely-real|clear stack",
    ]
    llm, claude = make_llm(conn, tmp_path, replies)
    report = await score(conn, llm, MATERIAL, GateSettings(match_threshold=70))
    assert (report.scored, report.gated_out, report.waiting) == (1, 2, 0)
    assert len(claude.calls) == 3  # the job without a description waits
    assert (
        "Sydney only" in claude.calls[0].prompt
        and "work rights: permanent resident" in claude.calls[0].prompt
    )
    statuses = {app_id: repo.get_application(conn, app_id).status for app_id in (strong, weak, shady)}  # type: ignore[union-attr]
    assert statuses == {strong: Status.SCORED, weak: Status.GATED_OUT, shady: Status.GATED_OUT}
    shady_job = repo.get_application(conn, shady)
    assert shady_job is not None
    evaluation = repo.latest_evaluation(conn, shady_job.job_id)
    assert evaluation is not None and evaluation.master == "java" and evaluation.ghost_risk == GhostRisk.HIGH


async def test_score_reports_how_many_jobs_still_wait(conn: sqlite3.Connection, tmp_path: Path) -> None:
    for n in range(3):
        add_job(conn, f"Engineer {n}", f"Co {n}")
    llm, _ = make_llm(conn, tmp_path, ["MATCH: 80|fit\nMASTER: fullstack\nLEGIT: likely-real|ok"])
    report = await score(conn, llm, MATERIAL, GateSettings(match_threshold=70), limit=1)
    assert (report.scored, report.waiting) == (1, 2)


def found_by(conn: sqlite3.Connection, *queries: str | None) -> int:
    """A job found by these searches (None: added by hand); its id."""
    job_id = 0
    for n, query in enumerate(queries):
        raw = RawJob(
            source=f"source{n}",
            source_id="1",
            platform=Platform.INDEED,
            url="https://example.com/1",
            title="Engineer",
            company="Acme",
            description="Python APIs. " * 30,
        )
        job, _ = repo.add_discovered(conn, raw, query=query)
        job_id = job.id
    return job_id


SEARCHES = [
    SearchQuery(keywords="data engineer", master="data"),
    SearchQuery(keywords="data analyst", master="data", enabled=False),
    SearchQuery(keywords="ai engineer", master="ai"),
    SearchQuery(keywords="developer"),
    SearchQuery(keywords="tester", master="gone"),
]


@pytest.mark.parametrize(
    ("queries", "master"),
    [
        (["data engineer"], "data"),
        (["data analyst"], "data"),  # turned off since: the job still came from it
        (["data engineer", "developer"], "data"),
        (["data engineer", "ai engineer"], ""),  # they disagree
        (["developer"], ""),
        (["tester"], ""),  # that CV is gone
        ([None], ""),  # added by hand
    ],
)
def test_a_job_is_scored_with_the_cv_of_its_search(
    conn: sqlite3.Connection, queries: list[str | None], master: str
) -> None:
    masters = {"main": "m", "data": "d", "ai": "a"}
    assert master_for(conn, found_by(conn, *queries), SEARCHES, masters) == master


async def test_the_search_s_cv_is_the_baseline_and_the_model_may_pick_another(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    job_id = found_by(conn, "data engineer")
    repo.mark_enriched(conn, job_id)
    material = Material(PROFILE, {"data": "# Alex Example\nDATA CV", "main": "# Alex Example\nMAIN CV"})
    llm, claude = make_llm(conn, tmp_path, ["MATCH: 80|fit\nMASTER: main\nLEGIT: likely-real|ok"])
    gate = GateSettings()
    await score(conn, llm, material, gate, queries=SEARCHES)
    baseline = claude.calls[0].prompt.split("=== Candidate facts")[0]
    assert "DATA CV" in baseline and "MAIN CV" not in baseline
    evaluation = repo.latest_evaluation(conn, job_id)
    assert evaluation is not None and evaluation.master == "main"


# ── draft (tailor loop) ──────────────────────────────────────────────────────


async def pdf_stub(html: str, out: Path) -> Path:
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(html)
    return out


def scored(conn: sqlite3.Connection, master: str = "fullstack") -> int:
    app_id = add_job(conn, "Backend Engineer", "Good Co")
    app = repo.get_application(conn, app_id)
    assert app is not None
    repo.add_evaluation(
        conn,
        Evaluation(
            job_id=app.job_id,
            score=85,
            ghost_risk=GhostRisk.LOW,
            master=master,
            provider="fake",
            prompt_version="1",
        ),
    )
    repo.transition(conn, app_id, Status.SCORED, actor=Actor.SYSTEM)
    return app_id


def test_the_judges_lead_in_line_is_not_a_note() -> None:
    issues = "Minor stretches only, within tolerance:\n- FastAPI tied to payments.\n- Built and ran."
    assert judge_notes(issues) == ["FastAPI tied to payments.", "Built and ran."]
    assert judge_notes("Check: the dates") == ["Check: the dates"]  # a colon inside a note is fine


def test_judge_verdicts() -> None:
    assert parse_judgement("VERDICT: PASS\nISSUES: none").passed
    failed = parse_judgement("VERDICT: FAIL\nISSUES: invented Kafka project")
    assert not failed.passed and failed.issues == "invented Kafka project"


async def test_draft_retries_with_the_problems_then_passes_the_judge(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = scored(conn)
    bad = resume(skills=[SkillRow(category="Languages", items="Rust")]).model_dump()
    llm, claude = make_llm(conn, tmp_path, [bad, resume().model_dump(), "VERDICT: PASS\nISSUES: none"])
    report = await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=pdf_stub)
    assert (report.drafted, report.flagged) == (1, 0)
    assert "AVOID THESE ISSUES" not in claude.calls[0].system
    assert "Fabricated skill: 'rust'" in claude.calls[1].system  # fresh call, told why
    assert "ORIGINAL RESUME:\n# Alex Example" in claude.calls[2].prompt  # the judge sees the master
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.DRAFTED and app.risk_flags == []
    folder = Path(str(app.cv_path)).parent
    text = (folder / "cv.txt").read_text()
    assert text.startswith("Alex Example\nBackend Engineer\nSydney, NSW\nalex@example.com\n\nSUMMARY")
    assert json.loads((folder / "tailor.json").read_text())["status"] == "approved"
    assert "Engineer at Acme Pty Ltd" in Path(str(app.cv_path)).read_text()  # the HTML handed to the printer


@pytest.mark.parametrize(
    ("cfg", "judged", "status"),
    [
        (DraftSettings(skip_review=True), "none", Status.READY),
        (DraftSettings(), "none", Status.DRAFTED),
        (DraftSettings(skip_review=True), "Minor stretch.", Status.DRAFTED),  # something to check
    ],
)
async def test_a_good_new_cv_is_approved_only_when_asked_to(
    conn: sqlite3.Connection, tmp_path: Path, cfg: DraftSettings, judged: str, status: Status
) -> None:
    app_id = scored(conn)  # 85
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), f"VERDICT: PASS\nISSUES: {judged}"])
    submit = SubmitSettings(auto_min_score=85)
    report = await draft(conn, llm, MATERIAL, cfg, tmp_path / "out", render=pdf_stub, submit=submit)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == status
    assert report.approved == (status == Status.READY)


async def test_a_cv_the_person_took_back_is_not_approved_again(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = scored(conn)
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), "VERDICT: PASS\nISSUES: none"])
    cfg, submit = DraftSettings(skip_review=True), SubmitSettings()
    await draft(conn, llm, MATERIAL, cfg, tmp_path / "out", render=pdf_stub, submit=submit)
    repo.decide(conn, app_id, "draft")
    await draft(conn, llm, MATERIAL, cfg, tmp_path / "out", render=pdf_stub, submit=submit)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.DRAFTED


async def test_the_standing_instructions_and_the_skills_rule_reach_the_model(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    material = Material(PROFILE, MATERIAL.masters, cv_template="Keep the tutoring project.")
    app = repo.get_application(conn, scored(conn))
    assert app is not None
    posting = repo.get_job(conn, app.job_id)
    assert posting is not None
    for add_skills in (False, True):
        llm, claude = make_llm(
            conn, tmp_path / str(add_skills), [resume().model_dump(), "VERDICT: PASS\nISSUES: none"]
        )
        cfg = DraftSettings(add_skills=add_skills)
        await tailor_resume(llm, material, "fullstack", posting, cfg, "Shorter")
        writer, judge = claude.calls
        assert "FOR EVERY CV" in writer.prompt and "Keep the tutoring project." in writer.prompt
        assert "Shorter" in writer.prompt
        assert ("Add NO other skill" in writer.system) is not add_skills
        assert ("You MAY add tools" in writer.system) is add_skills
        assert ("FAIL it, however close" in judge.prompt) is not add_skills


async def test_the_judges_notes_are_flagged_even_when_it_passes(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = scored(conn)
    reply = "VERDICT: PASS\nISSUES: Minor stretch: Kubernetes is learnable from Docker."
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), reply])
    await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=pdf_stub)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.risk_flags == [
        "judge: Minor stretch: Kubernetes is learnable from Docker."
    ]


async def test_each_judge_note_is_its_own_flag_and_the_header_is_not_judged(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = scored(conn)
    reply = "VERDICT: PASS\nISSUES:\n- Minor stretch: FastAPI tied to payments.\n- Check the summary wording."
    llm, claude = make_llm(conn, tmp_path, [resume().model_dump(), reply])
    await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=pdf_stub)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.risk_flags == [
        "judge: Minor stretch: FastAPI tied to payments.",
        "judge: Check the summary wording.",
    ]
    judged = claude.calls[1].prompt
    assert "HEADER (from the candidate's profile, not judged):" in judged and "alex@example.com" in judged


async def test_a_draft_the_judge_never_passes_is_kept_with_flags(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = scored(conn)
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), "VERDICT: FAIL\nISSUES: invented metric"])
    await draft(conn, llm, MATERIAL, DraftSettings(max_retries=0), tmp_path / "out", render=pdf_stub)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.DRAFTED
    assert app.risk_flags == ["judge: invented metric"]


async def test_lenient_mode_skips_the_judge(conn: sqlite3.Connection, tmp_path: Path) -> None:
    scored(conn)
    llm, claude = make_llm(conn, tmp_path, [resume().model_dump()])
    report = await draft(
        conn, llm, MATERIAL, DraftSettings(validation_mode="lenient"), tmp_path / "o", render=pdf_stub
    )
    assert report.drafted == 1 and len(claude.calls) == 1


# ── cover ────────────────────────────────────────────────────────────────────


async def test_an_edited_cv_is_saved_printed_again_and_noted(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = scored(conn)
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), "VERDICT: PASS\nISSUES: Minor stretch."])
    await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=pdf_stub)
    text = "Alex Example\nBackend Engineer\n\nSUMMARY\nBackend engineer, in my own words."
    await edit_cv(conn, app_id, text + "\n\n", render=pdf_stub)
    await edit_cv(conn, app_id, text, render=pdf_stub)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.DRAFTED
    assert (Path(str(app.cv_path)).parent / "cv.txt").read_text() == text
    assert "in my own words" in Path(str(app.cv_path)).read_text()  # the HTML handed to the printer
    assert app.risk_flags == ["judge: Minor stretch.", EDITED]  # the checks ran on the old text; said once
    assert [e.note for e in repo.events_for(conn, app_id)][-2:] == ["CV edited by you", "CV edited by you"]

    with pytest.raises(NotEditable, match="empty"):
        await edit_cv(conn, app_id, "  \n", render=pdf_stub)
    other = add_job(conn, "Data Engineer", "Other Co")
    with pytest.raises(NotEditable, match="discovered"):
        await edit_cv(conn, other, text, render=pdf_stub)


async def test_a_redraft_uses_the_chosen_master_and_the_request(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = scored(conn)
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), "VERDICT: PASS"])
    await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=pdf_stub)
    repo.transition(conn, app_id, Status.READY, actor=Actor.HUMAN)
    repo.update_application(conn, app_id, cover_path=tmp_path / "cover.pdf", risk_flags=["cover: has [TODO]"])

    llm, claude = make_llm(conn, tmp_path, [resume(summary="Shorter.").model_dump(), "VERDICT: PASS"])
    request = "Leave out the payments line."
    await redraft(
        conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", app_id, "java", request, render=pdf_stub
    )
    assert "Java work at Other Co" in claude.calls[0].prompt and request in claude.calls[0].prompt
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.READY  # still applying: only its letter is to write again
    assert app.cover_path is None and app.risk_flags == []
    assert "Shorter." in (Path(str(app.cv_path)).parent / "cv.txt").read_text()
    assert json.loads((Path(str(app.cv_path)).parent / "tailor.json").read_text())["master"] == "java"
    assert repo.events_for(conn, app_id)[-1].note == f"redrafted from java: approved; asked: {request}"

    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), "VERDICT: PASS"])
    await redraft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", app_id, None, "", render=pdf_stub)
    app = repo.get_application(conn, app_id)
    assert app is not None and app.status == Status.READY  # again: the status stays
    assert repo.events_for(conn, app_id)[-1].note == "redrafted from java: approved"  # its last master

    with pytest.raises(NotEditable, match="no master"):
        await redraft(
            conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", app_id, "rust", "", render=pdf_stub
        )


def test_cover_is_cut_to_greeting_body_and_sign_off() -> None:
    raw = "Here you go:\nDear Hiring Manager,\n\nI built billing.\n\nBest regards,\nAlex\nalex@example.com"
    assert (
        normalize_cover(raw, "Alex Example")
        == "Dear Hiring Manager,\n\nI built billing.\n\nKind regards,\nAlex Example"
    )


@pytest.mark.parametrize("end", ["Cheers,\nAlex Example", "Warm wishes,\n\nAlex Example", "Alex Example"])
def test_a_letter_has_one_sign_off(end: str) -> None:
    letter = normalize_cover(f"Dear team,\n\nI built billing.\n\n{end}", "Alex Example")
    assert letter == "Dear team,\n\nI built billing.\n\nKind regards,\nAlex Example"


async def test_ready_applications_get_a_cover_letter(conn: sqlite3.Connection, tmp_path: Path) -> None:
    app_id = scored(conn)
    skills = [SkillRow(category="Tools", items="Python, Kubernetes, Helm")]
    llm, _ = make_llm(conn, tmp_path, [resume(skills=skills).model_dump(), "VERDICT: PASS"])
    await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=pdf_stub)
    repo.transition(conn, app_id, Status.READY, actor=Actor.HUMAN)
    llm, claude = make_llm(
        conn, tmp_path, ["Dear team,\n\nI built billing at [TODO: team name].\n\nKind regards,\nAlex"]
    )
    report = await cover(conn, llm, MATERIAL, DraftSettings(), render=pdf_stub)
    assert report.written == 1
    prompt = claude.calls[0].prompt
    assert "SUMMARY" in prompt and "Built billing for 4,000 customers." in prompt  # tailored CV + master
    # in the tailored skills, not in the master: at most "familiar with"
    assert "(Kubernetes, Helm)" in prompt
    assert '"Alex Example"' in claude.calls[0].system
    app = repo.get_application(conn, app_id)
    assert app is not None and app.cover_path is not None
    assert app.risk_flags[-1] == "cover: has [TODO] placeholders to fill in"
    assert (await cover(conn, llm, MATERIAL, DraftSettings(), render=pdf_stub)).written == 0  # once


# ── render (pdf.py) ──────────────────────────────────────────────────────────


def test_assembled_text_parses_back_into_sections() -> None:
    text = assemble_resume_text(resume(), PROFILE)
    parsed = parse_resume(text)
    assert (parsed["name"], parsed["title"], parsed["location"]) == (
        "Alex Example",
        "Backend Engineer",
        "Sydney, NSW",
    )
    assert set(parsed["sections"]) == {"SUMMARY", "TECHNICAL SKILLS", "EXPERIENCE", "PROJECTS", "EDUCATION"}
    entries = parse_entries(parsed["sections"]["EXPERIENCE"])
    assert entries == [
        {"title": "Engineer at Acme Pty Ltd", "subtitle": "Python | 2022 - now", "bullets": ["Built billing"]}
    ]


@pytest.mark.parametrize("header", ["WEB DEVELOPER at Acme Pty Ltd"])
def test_html_is_escaped_and_caps_titles_stay_entries(header: str) -> None:
    data = resume(
        experience=[Entry(header=header, bullets=["Cut <script> time"])],
        summary="R&D engineer",
    )
    html = build_resume_html(parse_resume(assemble_resume_text(data, PROFILE)))
    assert "R&amp;D" in html and "&lt;script&gt;" in html and "<script>" not in html
    assert header in html


def test_certifications_and_publications_must_come_from_the_master() -> None:
    master = MASTER + "\n## Certifications\n- **AWS Certified Solutions Architect - Associate**"
    kept = resume(certifications=["AWS Certified Solutions Architect - Associate"])
    assert validate_resume(kept, master=master).passed  # markdown emphasis ignored
    invented = resume(certifications=["CKA Kubernetes Administrator"])
    assert validate_resume(invented, master=master).errors == [
        "Not in the base resume: 'CKA Kubernetes Administrator'"
    ]
    text = assemble_resume_text(kept, PROFILE)
    assert "CERTIFICATIONS\n- AWS Certified" in text and "PUBLICATIONS" not in text
    html = build_resume_html(parse_resume(text))
    assert "<li>AWS Certified Solutions Architect - Associate</li>" in html
    assert set(parse_resume(text)["sections"]) >= {"CERTIFICATIONS", "EDUCATION"}


def test_tools_added_for_the_job_are_found() -> None:
    from jobbot.pipeline.cover import learnable_tools

    cv = "TECHNICAL SKILLS\nCloud: AWS (EC2, Lambda), Docker\nLanguages: Python\n\nEXPERIENCE\nPython at Acme"
    assert learnable_tools(cv, "Used AWS EC2, Docker and Python at Acme") == ["Lambda"]


async def test_score_reports_each_result_and_why_it_was_gated(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    add_job(conn, "Backend Engineer", "Good Co")
    add_job(conn, "Sales Lead", "Weak Co")
    add_job(conn, "Engineer", "Shady Co")
    replies = [
        "MATCH: 90|fit\nMASTER: java\nLEGIT: suspicious|contradictions",
        "MATCH: 20|sales role\nMASTER: fullstack\nLEGIT: caution|thin",
        "MATCH: 85|strong fit\nMASTER: fullstack\nLEGIT: likely-real|clear stack",
    ]
    llm, _ = make_llm(conn, tmp_path, replies)
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await score(conn, llm, MATERIAL, GateSettings(match_threshold=70))
    done = {e.label: (e.result, e.text) for e in seen if e.kind == "item" and e.result != "busy"}
    assert done["Good Co · Backend Engineer"] == ("ok", "85 → draft")
    assert done["Weak Co · Sales Lead"] == ("skip", "20: gated, score below 70")
    assert done["Shady Co · Engineer"] == ("skip", "90: gated, high ghost risk")
    assert seen[0].total == 3 and any(e.result == "busy" for e in seen)


async def test_draft_and_cover_report_each_application(conn: sqlite3.Connection, tmp_path: Path) -> None:
    app_id = scored(conn)
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), "VERDICT: PASS"])
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=pdf_stub)
    items = [(e.result, e.application_id) for e in seen if e.kind == "item" and e.result != "busy"]
    assert items == [("ok", app_id)]
    repo.transition(conn, app_id, Status.READY, actor=Actor.HUMAN)
    llm, _ = make_llm(conn, tmp_path, ["Dear team,\n\nI built billing.\n\nKind regards,\nAlex"])
    seen.clear()
    with progress.reporting(seen.append):
        await cover(conn, llm, MATERIAL, DraftSettings(), render=pdf_stub)
    [written] = [e for e in seen if e.kind == "item" and e.result != "busy"]
    assert (written.stage, written.application_id) == ("write_cover_letters", app_id)
    assert written.result in ("ok", "warn") and written.text.startswith(
        "written"
    )  # warn: the check flagged it


async def test_score_reports_a_provider_error_after_the_busy_item(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    app_id = add_job(conn, "Backend Engineer", "Good Co")
    llm, _ = make_llm(conn, tmp_path, [ProviderError("claude: overloaded")])
    seen: list[progress.Event] = []
    with progress.reporting(seen.append):
        await score(conn, llm, MATERIAL, GateSettings(match_threshold=70))
    items = [(e.result, e.application_id) for e in seen if e.kind == "item"]
    assert items == [("busy", app_id), ("error", app_id)]


async def test_one_skipped_while_its_cv_is_written_does_not_end_the_run(
    conn: sqlite3.Connection, tmp_path: Path
) -> None:
    first, second = scored(conn), add_job(conn, "Platform Engineer", "Other Co")
    repo.transition(conn, second, Status.SCORED, actor=Actor.SYSTEM)
    passed = "VERDICT: PASS\nISSUES: none"
    llm, _ = make_llm(conn, tmp_path, [resume().model_dump(), passed] * 2)
    skipped: list[int] = []

    async def print_and_skip(html: str, out: Path) -> Path:
        if not skipped:
            app = repo.pending(conn, repo.Stage.TAILOR_CVS)[0]
            skipped.append(app.id)
            repo.transition(conn, app.id, Status.SKIPPED, actor=Actor.HUMAN)
        return await pdf_stub(html, out)

    report = await draft(conn, llm, MATERIAL, DraftSettings(), tmp_path / "out", render=print_and_skip)
    assert report.drafted == 1 and report.errors == []
    states = {app_id: repo.get_application(conn, app_id).status for app_id in (first, second)}  # type: ignore[union-attr]
    assert states.pop(skipped[0]) == Status.SKIPPED  # the person's decision counts
    assert list(states.values()) == [Status.DRAFTED]


async def test_one_skipped_while_it_is_scored_does_not_end_the_run(
    conn: sqlite3.Connection, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    for company in ("Good Co", "Other Co"):
        add_job(conn, "Backend Engineer", company)
    llm, _ = make_llm(conn, tmp_path, ["MATCH: 85|fit\nMASTER: fullstack\nLEGIT: likely-real|ok"] * 2)
    skipped: list[int] = []
    keep = repo.add_evaluation

    def keep_and_skip(conn: sqlite3.Connection, evaluation: Evaluation) -> None:
        keep(conn, evaluation)
        app = repo.application_for_job(conn, evaluation.job_id)
        if app is not None and not skipped:
            skipped.append(app.id)
            repo.transition(conn, app.id, Status.SKIPPED, actor=Actor.HUMAN)

    monkeypatch.setattr(repo, "add_evaluation", keep_and_skip)
    report = await score(conn, llm, MATERIAL, GateSettings(match_threshold=70))
    assert report.scored == 1
    assert repo.count_by_status(conn) == {Status.SKIPPED: 1, Status.SCORED: 1}


def test_the_cv_title_falls_back_to_the_job_title_not_a_profession() -> None:
    untitled = resume().model_copy(update={"title": ""})
    text = assemble_resume_text(untitled, PROFILE, "Registered Nurse")
    assert text.splitlines()[1] == "Registered Nurse"


def test_a_second_cv_does_not_take_over_as_the_default_one() -> None:
    def material(*names: str) -> Material:
        return Material(CandidateProfile(), {name: f"{name} CV" for name in names})

    assert baseline(material("data-analyst", "main"), "") == "main CV"  # not the first by name
    assert baseline(material("data-analyst", "main"), "data-analyst") == "data-analyst CV"
    assert baseline(material("analyst", "engineer"), "") == "analyst CV"
