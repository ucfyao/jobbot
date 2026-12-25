-- jobbot schema. Applied on every connect; every statement is idempotent.
-- No migrations: while there is no data worth keeping, change this file and delete data/jobbot.db.
-- Timestamps are ISO-8601 UTC text. JSON columns hold arrays.

CREATE TABLE IF NOT EXISTS jobs (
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
CREATE TABLE IF NOT EXISTS job_sources (
    source    TEXT    NOT NULL,
    source_id TEXT    NOT NULL,
    job_id    INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    url       TEXT    NOT NULL,
    seen_at   TEXT    NOT NULL,
    query     TEXT,   -- the search's keywords when this source first found it; NULL before it was recorded
    PRIMARY KEY (source, source_id)
);
CREATE INDEX IF NOT EXISTS idx_job_sources_job ON job_sources(job_id);

CREATE TABLE IF NOT EXISTS evaluations (
    id             INTEGER PRIMARY KEY,
    job_id         INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    score          INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
    ghost_risk     TEXT    NOT NULL,
    reasons_json   TEXT    NOT NULL DEFAULT '[]',
    master         TEXT    NOT NULL DEFAULT '',
    provider       TEXT    NOT NULL,
    prompt_version TEXT    NOT NULL,
    created_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evaluations_job ON evaluations(job_id);

-- One application per job; its status is the pipeline position.
CREATE TABLE IF NOT EXISTS applications (
    id              INTEGER PRIMARY KEY,
    job_id          INTEGER NOT NULL UNIQUE REFERENCES jobs(id) ON DELETE CASCADE,
    status          TEXT    NOT NULL,
    cv_path         TEXT,
    cover_path      TEXT,
    risk_flags_json TEXT    NOT NULL DEFAULT '[]',
    submitted_at    TEXT,
    outcome         TEXT,
    round           TEXT,   -- the interview round while status is interview (pipeline/board.py)
    confirmed       INTEGER NOT NULL DEFAULT 1,  -- 0: jobbot pressed Send and saw no confirmation yet
    filling_since   TEXT,   -- jobbot has its form open: the person waits (repo.filling)
    created_at      TEXT    NOT NULL,
    updated_at      TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);

-- Append-only history of every status change.
CREATE TABLE IF NOT EXISTS events (
    id             INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    from_status    TEXT,
    to_status      TEXT    NOT NULL,
    actor          TEXT    NOT NULL,
    note           TEXT    NOT NULL DEFAULT '',
    created_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_application ON events(application_id);

-- What the person writes down about an application: calls, interview questions, salary talks.
CREATE TABLE IF NOT EXISTS notes (
    id             INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    text           TEXT    NOT NULL,
    created_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_application ON notes(application_id);

-- Every answer given on a form, and where it came from (config | rule | model | human).
CREATE TABLE IF NOT EXISTS answers_log (
    id             INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    question       TEXT    NOT NULL,
    answer         TEXT    NOT NULL,
    source         TEXT    NOT NULL,
    created_at     TEXT    NOT NULL,
    run_id         INTEGER REFERENCES apply_runs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS apply_runs (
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
CREATE INDEX IF NOT EXISTS idx_apply_runs_application ON apply_runs(application_id);

-- Model calls per day, stage and provider: what the daily limits count.
CREATE TABLE IF NOT EXISTS quota_ledger (
    day       TEXT    NOT NULL,
    stage     TEXT    NOT NULL,
    provider  TEXT    NOT NULL,
    calls     INTEGER NOT NULL DEFAULT 0,
    turns     INTEGER NOT NULL DEFAULT 0,
    limit_hit INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, stage, provider)
);

-- Every run of a model CLI, failed ones and retries too (llm/usage.py), kept for 90 days. Never what was
-- asked or answered. A number the CLI did not give is NULL.
CREATE TABLE IF NOT EXISTS model_calls (
    id             INTEGER PRIMARY KEY,
    at             TEXT    NOT NULL,
    stage          TEXT    NOT NULL,
    provider       TEXT    NOT NULL,
    model          TEXT,                     -- NULL: the program's own default
    application_id INTEGER REFERENCES applications(id) ON DELETE SET NULL,
    outcome        TEXT    NOT NULL,         -- ok | error | limit
    input_tokens   INTEGER,                  -- without the cached ones
    cached_tokens  INTEGER,
    output_tokens  INTEGER,
    turns          INTEGER,
    seconds        REAL    NOT NULL DEFAULT 0,
    error          TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_model_calls_at ON model_calls(at);

-- The latest known use of each subscription, a row for each window (300 minutes is 5 hours). The row with
-- minutes 0 is there while the provider is stopped: no call is made before its resets_at.
CREATE TABLE IF NOT EXISTS provider_limits (
    provider     TEXT    NOT NULL,
    minutes      INTEGER NOT NULL,
    used_percent REAL    NOT NULL,
    resets_at    TEXT,
    read_at      TEXT    NOT NULL,
    PRIMARY KEY (provider, minutes)
);

-- Emails read from Gmail for tracking (mail/sync.py): each is classified once, then kept so it is
-- never read again. state: changed (moved its application) | matched (linked, status already right)
-- | pending (for the person) | ignored | dismissed | undone.
CREATE TABLE IF NOT EXISTS mail_messages (
    id             INTEGER PRIMARY KEY,
    gmail_id       TEXT    NOT NULL UNIQUE,
    thread_id      TEXT    NOT NULL DEFAULT '',
    sender         TEXT    NOT NULL DEFAULT '',
    subject        TEXT    NOT NULL DEFAULT '',
    snippet        TEXT    NOT NULL DEFAULT '',
    received_at    TEXT    NOT NULL,
    relevant       INTEGER NOT NULL DEFAULT 0,
    stage          TEXT    NOT NULL DEFAULT 'no_change',
    confidence     INTEGER NOT NULL DEFAULT 0,
    reason         TEXT    NOT NULL DEFAULT '',
    application_id INTEGER REFERENCES applications(id) ON DELETE SET NULL,
    event_id       INTEGER REFERENCES events(id) ON DELETE SET NULL,
    state          TEXT    NOT NULL,
    created_at     TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mail_state ON mail_messages(state);

-- Every run, from the dashboard, the CLI or the daily schedule (db/run_log.py). outcome stays NULL
-- while it runs; one left NULL for long was interrupted.
CREATE TABLE IF NOT EXISTS runs (
    id          INTEGER PRIMARY KEY,
    kind        TEXT    NOT NULL,            -- run | apply | mail | login
    label       TEXT    NOT NULL,
    trigger     TEXT    NOT NULL,            -- dashboard | cli | schedule
    started_at  TEXT    NOT NULL,
    finished_at TEXT,
    outcome     TEXT,                        -- ok | error | stopped
    summary     TEXT    NOT NULL DEFAULT '',
    stages_json TEXT    NOT NULL DEFAULT '[]',
    error       TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_finished ON runs(finished_at);

-- What each run did, line by line: kind start | item | end, result ok | skip | warn | error | info.
CREATE TABLE IF NOT EXISTS run_log (
    id             INTEGER PRIMARY KEY,
    run_id         INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    at             TEXT    NOT NULL,
    stage          TEXT    NOT NULL,
    kind           TEXT    NOT NULL,
    result         TEXT    NOT NULL,
    application_id INTEGER REFERENCES applications(id) ON DELETE SET NULL,
    label          TEXT    NOT NULL DEFAULT '',
    text           TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_run_log_run ON run_log(run_id);
