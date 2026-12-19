-- jobbot schema v1. Timestamps are ISO-8601 UTC text. JSON columns hold arrays.

CREATE TABLE jobs (
    id            INTEGER PRIMARY KEY,
    fingerprint   TEXT    NOT NULL UNIQUE,
    platform      TEXT    NOT NULL,
    url           TEXT    NOT NULL,
    title         TEXT    NOT NULL,
    company       TEXT    NOT NULL,
    location      TEXT    NOT NULL DEFAULT '',
    description   TEXT    NOT NULL DEFAULT '',
    apply_url     TEXT,
    ats           TEXT    NOT NULL DEFAULT 'unknown',
    salary        TEXT,
    work_mode     TEXT,
    posted_at     TEXT,
    discovered_at TEXT    NOT NULL,
    enriched_at   TEXT,
    closed_at     TEXT
);

-- Every place a job was seen; a job found on two platforms has two rows.
CREATE TABLE job_sources (
    source    TEXT    NOT NULL,
    source_id TEXT    NOT NULL,
    job_id    INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    url       TEXT    NOT NULL,
    seen_at   TEXT    NOT NULL,
    PRIMARY KEY (source, source_id)
);
CREATE INDEX idx_job_sources_job ON job_sources(job_id);

CREATE TABLE evaluations (
    id             INTEGER PRIMARY KEY,
    job_id         INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    score          INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
    ghost_risk     TEXT    NOT NULL,
    reasons_json   TEXT    NOT NULL DEFAULT '[]',
    fact_ids_json  TEXT    NOT NULL DEFAULT '[]',
    provider       TEXT    NOT NULL,
    prompt_version TEXT    NOT NULL,
    created_at     TEXT    NOT NULL
);
CREATE INDEX idx_evaluations_job ON evaluations(job_id);

-- One application per job; its status is the pipeline position.
CREATE TABLE applications (
    id              INTEGER PRIMARY KEY,
    job_id          INTEGER NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
    status          TEXT    NOT NULL,
    cv_path         TEXT,
    cover_path      TEXT,
    risk_flags_json TEXT    NOT NULL DEFAULT '[]',
    submitted_at    TEXT,
    outcome         TEXT,
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL
);
CREATE INDEX idx_applications_status ON applications(status);

-- Append-only history of every status change.
CREATE TABLE events (
    id             INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    from_status    TEXT,
    to_status      TEXT    NOT NULL,
    actor          TEXT    NOT NULL,
    note           TEXT    NOT NULL DEFAULT '',
    created_at     TEXT    NOT NULL
);
CREATE INDEX idx_events_application ON events(application_id);

-- Every answer given on a form, and where it came from (config | rule | model | human).
CREATE TABLE answers_log (
    id             INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    question       TEXT    NOT NULL,
    answer         TEXT    NOT NULL,
    source         TEXT    NOT NULL,
    created_at     TEXT    NOT NULL
);

CREATE TABLE apply_runs (
    id             INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    applier        TEXT    NOT NULL,
    result         TEXT    NOT NULL,
    reason         TEXT    NOT NULL DEFAULT '',
    steps          INTEGER NOT NULL DEFAULT 0,
    trace_dir      TEXT,
    screenshot     TEXT,
    created_at     TEXT    NOT NULL
);
CREATE INDEX idx_apply_runs_application ON apply_runs(application_id);

-- Subscription usage per day, stage and provider.
CREATE TABLE quota_ledger (
    day       TEXT    NOT NULL,
    stage     TEXT    NOT NULL,
    provider  TEXT    NOT NULL,
    calls     INTEGER NOT NULL DEFAULT 0,
    turns     INTEGER NOT NULL DEFAULT 0,
    limit_hit INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, stage, provider)
);

-- Company-level memory, independent of jobs, so a dropped company is not re-scored every day.
CREATE TABLE companies_seen (
    company_norm TEXT PRIMARY KEY,
    company      TEXT NOT NULL,
    decision     TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
);
