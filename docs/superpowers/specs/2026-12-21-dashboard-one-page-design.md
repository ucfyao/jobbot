# Dashboard redesign: one page, a run console with history, a deeper Stats page

Date: 2026-12-21. Status: approved in brainstorming, not yet planned.

## Why

The dashboard has six pages (Applications, Interviews, Emails, Stats, Brief, Settings), a Run side
panel, a job sheet and an Add job dialog. Several of them show the same applications from another angle,
and the parts that matter most are the hardest to see:

- A run is a black box. `_stages_work` (`server/app.py`) writes the log only after every stage has
  finished, so for minutes the dashboard shows a spinner and a label. The log lives in memory and is lost
  when `jobbot serve` restarts. There is no record of past runs, including the daily scheduled one.
- Brief only repeats the last run's summary; with no `last_run.json` it falls back to a stale `brief.md`.
- Interviews is a kanban of eight lanes; at today's volume its only card sits off-screen in Closed.
- Emails is a confirm queue about sent applications, on a page of its own.
- Stats has three small tables (platform, ATS, score band) and a row of status chips.

## Decisions

1. Two tabs, **Applications** and **Stats**, plus a gear for Settings. No sidebar.
2. Applications is one page: a segmented control replaces the KPI cards and the Interviews and Emails
   pages. Sent applications are a grouped table, not a board.
3. A **run console** docked at the bottom replaces the Run panel and the Brief page. It shows each run as
   it happens, item by item, and keeps a **history of every run** in the database.
4. While a run goes, the table refreshes every 2 seconds and marks the rows the run touched.
5. Stats is rebuilt around three analyses: funnel and drop-off, weekly trend, breakdown by dimension.
6. Delivered as three PRs, in this order: run log, one-page Applications, Stats.

Out of scope: a kanban view, a stop button for runs, efficiency/cost analytics (time in stage, model
usage charts), exporting data.

## 1. Layout

Top bar, left to right: logo, tabs `Applications` / `Stats`, then `+ Add job`, `▶ Run ▾`, `⚙`.

- The Run button reflects the current task: idle (dark, "Run"), running (blue, "⟳ score 6/14", a click
  expands the console), waiting for the person (amber, "N waiting for you", a click expands the console).
- `⚙` replaces the main area with the existing Settings page (its four tabs unchanged) and a "← Back"
  link. The light/dark switch moves into Settings.
- The run console sits under the main area on both tabs and on Settings.
- The job sheet and the Add job dialog are unchanged.
- Removed: `app-sidebar`, `board-page`, `mail-page` (its pending item moves, see §2), `brief-page`,
  `task-sheet` (its decision cards move, see §3), `kpi-cards`. `site-header` is rewritten.
- localStorage: the old `jobbot-page` value is ignored; the new `jobbot-view` holds the tab and the
  Applications segment. `jobbot-filters` and `jobbot-settings-tab` stay.
- README screenshots (`docs/images/brief.png`, `run.png`, `applications.png`) are replaced in the PR that
  changes the screen they show.

## 2. Applications

From the top: config errors and the setup reminder (unchanged), the segmented control, filters, the
table.

### Segments

| Segment | Statuses | Count shown |
|---|---|---|
| To review | drafted | yes |
| Ready | ready | yes |
| Needs you | needs_manual, blocked | yes |
| Sent | submitted, replied, interview, offer, rejected, ghosted | yes |
| All | every status | no |

The first three and Sent are visually separated: the first three are things to act on, Sent is
follow-up. Counts come from `/api/overview` as the KPI cards do today. The selected segment is kept in
`jobbot-view`. The Status filter dropdown shows only on All; search, source and score filters stay on
every segment except Sent.

To review, Ready, Needs you and All use the existing `JobsTable` with its selection, bulk Ready/Skip,
sorting and paging. Stepping through the job sheet with J/K works within the segment, as now.

### Sent

A table grouped by where each application stands, built from the existing `/api/board` (no new
endpoint). Groups, in order: In interviews (screening, assessment, interviews, final), Offer, Replied,
Waiting (applied), Closed. Closed is collapsed by default; empty groups are hidden.

Columns: company and title, stage (a dropdown of the moves `targets()` allows today, calling
`moveLane`), days since sent, last note. A row opens the job sheet.

When Gmail is connected and emails wait for confirmation, a banner above the table reads "N emails to
confirm" and opens a dialog holding today's pending list (the `Pending` component from `mail-page.tsx`)
and the recent list with Undo. With Gmail not connected there is no banner: connecting lives in
Settings → Integrations.

## 3. Run console and run history

### Console

- **Collapsed** (default): one line with the latest run: when, trigger (dashboard, CLI, scheduled),
  outcome, its main counts and duration. While a run goes: the stage strip and elapsed time.
- **Expanded** (about 40vh; opens by itself when a run starts from the dashboard or a decision waits):
  - Header: the stage strip of the selected run: done stages with their count (✓ discover 14), the
    current one with progress (⟳ score 6/14), the rest pending (○ draft).
  - Left column: run history, newest first, each with when, trigger, outcome mark and a one-line
    summary. Loads 50 at a time.
  - Right: the selected run's events, monospace, one per line: time, result mark, stage, the job
    ("Company · Title") and a short text. A line with a job opens it in the job sheet. While a run goes
    it is selected and follows the newest line unless the person scrolled up.
- **Decisions** (sign in, send this application?, needs your answer) show as cards pinned at the top of
  the expanded console, reusing `DecisionCard` from `task-sheet.tsx`.

### Run menu (`▶ Run ▾`)

Replaces the Run panel:

- Run (the default stages) — one click.
- Run stages… — a small dialog with the stage checkboxes.
- Apply, dry run (N ready).
- Apply and confirm each send… — a small dialog with the "at most" limit (1–50, clamped).
- Read Gmail (only when connected).
- A footer line with today's model calls per stage against their caps (moved from the sidebar).

While a task runs, the items that would start another are disabled with the reason in a tooltip.

### Live table

While a task runs, the dashboard polls the task every 1.5 s (as now) and the jobs list, overview and
board every 2 s (now only after the task ends). Rows whose application appears in the current run's
events get a light tint and a "this run" badge until the next run starts; the row named by the latest
`busy` event shows a spinner in its score cell. Rows keep their sort order; selection and the open sheet
are keyed by id and survive the refresh.

### Events

A new module `pipeline/progress.py` holds the current reporter in a `ContextVar`; the default does
nothing, so library code and tests are unaffected. Stages call:

- `stage_start(stage, total)` — `total` may be `None` when unknown.
- `item(stage, result, text, application_id=None, label="")` — `result` is one of `ok`, `skip`, `warn`,
  `error`, `busy`; `label` is "Company · Title".
- `stage_end(stage, summary, errors)`.

Where they are called:

| Stage | Unit of progress | Item examples |
|---|---|---|
| discover | source × query | `ok` "LinkedIn 'Backend Engineer': 9 found, 4 new" |
| enrich | job | `ok` read, `warn` login wall, `error` fetch failed |
| score | application | `ok` "72 → draft", `skip` "gated: title has 'graduate'" |
| draft | application | `ok` "master: backend", `warn` judge notes |
| cover | application | `ok`, `error` |
| track | stage only | summary line |
| apply | application | `busy` filling, `ok` sent / dry run filled, `warn` needs you, `error` blocked |
| mail, login, redraft | — | their existing lines become `item` events with no application |

`runner.run` emits `stage_start`/`stage_end` around each stage, including a failed one
(`stage_end` with summary "failed" and the error), and keeps going as it does now.

### Storage

Two tables in `db/schema.sql` (created by the existing `CREATE TABLE IF NOT EXISTS` migration path):

```sql
CREATE TABLE IF NOT EXISTS runs (
    id          INTEGER PRIMARY KEY,
    kind        TEXT NOT NULL,           -- run | apply | mail | login | redraft
    label       TEXT NOT NULL,
    trigger     TEXT NOT NULL,           -- dashboard | cli | schedule
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    outcome     TEXT,                    -- ok | error | stopped; NULL while running
    summary     TEXT NOT NULL DEFAULT '',
    stages_json TEXT NOT NULL DEFAULT '[]', -- [{stage, done, total, summary, errors, seconds}]
    error       TEXT
);
CREATE TABLE IF NOT EXISTS run_log (
    id             INTEGER PRIMARY KEY,
    run_id         INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    at             TEXT NOT NULL,
    stage          TEXT NOT NULL,
    kind           TEXT NOT NULL,           -- start | item | end
    result         TEXT NOT NULL,
    application_id INTEGER REFERENCES applications(id) ON DELETE SET NULL,
    label          TEXT NOT NULL DEFAULT '',
    text           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_run_log_run ON run_log(run_id);
```

- A reporter that writes to these tables is installed for every task the server starts and for the CLI
  commands `run` and `apply` (the daily schedule runs `jobbot run`). Each event is written as it
  happens, on a connection of the recorder's own (never the pipeline's, so a rollback cannot drop log
  rows), so a crash leaves a partial run (finished_at NULL) that the history shows as "interrupted"
  once no task is running and it started more than 6 hours ago.
- The item in progress (`busy`) is not stored and not in the event list: the dashboard reads it as
  `TaskState.current`, shown live only.
- A run whose stage failed finishes with outcome `error`, keeping its summary.
- The CLI reporter also prints each event to stdout in the same format the console shows, so
  `jobbot run` in a terminal and the dashboard read the same.
- `trigger`: the server passes `dashboard`; the CLI passes `cli`, or `schedule` when the environment
  variable `JOBBOT_TRIGGER=schedule` is set. `jobbot schedule` adds that variable to the launchd plist
  and the printed crontab line.
- Retention: on starting a run, delete runs that finished (or, if interrupted, started) more than 90 days ago (their events cascade).
  At most 2,000 events per run; past that, one `warn` event says the rest were dropped.
- `last_run.json` is no longer written or read. `notify.brief()` and the channels (brief file, macOS
  notification, command) keep working from the run's lines.

### API

- `GET /api/runs?before=<id>&limit=50` — run summaries, newest first.
- `GET /api/runs/{id}` — one run with its stages and events.
- `GET /api/task` (existing) — adds `run_id`, `stages` and the last 200 `events` of the current task.
  `lines` is removed: the console reads events, and nothing else reads it.
- `GET /api/brief` is removed.

## 4. Stats

A time range picker (last 7, 30, 90 days, all time) filters by **discovered date**: each analysis
follows the jobs found in the range through every later step, so the steps add up.

### Funnel and drop-off

Steps, each with its count and the share of the step before:

1. Found — every job stored by discover. Postings dropped at search time (exclude rules, location,
   a company already gated out) are never stored; their counts appear per run in the run log's discover
   events, not here.
2. Passed the gate — scored and not gated out.
3. CV drafted.
4. You approved — reached ready.
5. Sent — `submitted_at` set.
6. Answered — reached any status in `track.ANSWERED` (replied, interview, rejected, offer), as today.
7. Interview — reached interview.
8. Offer.

Beside each step that loses applications, the main reasons with counts (top 3, then "other"):

- Gate: "high ghost risk" when the latest evaluation's `ghost_risk` is high, otherwise "score below the
  threshold" (the two causes `score.gated()` has); not yet scored counts as in progress.
- Your review: skipped, and still waiting to be reviewed.
- Sending: needs you and blocked, with the latest `apply_runs.reason`; still ready.
- After sending: no answer yet, ghosted, rejected.

Steps not yet reached are counted as "still in progress", not as lost.

### Weekly trend

Four small bar charts side by side, the last 12 ISO weeks: found, drafted, sent, answered — each counted
in the week the event happened (not the discovery week). This section ignores the range picker.

### Breakdown

The funnel's counts split by one dimension at a time, picked from pills: source (`jobs.platform`), ATS,
score band (`track.band`), master CV (`evaluations.master`), location (the text before the first comma,
trimmed; empty as "(none)"), work mode (`jobs.work_mode`, empty as "(unknown)"), search query. Columns: found, passed the gate %, sent, answered %, interview %. Sorted by found.

Search query needs a new column, `job_sources.query TEXT`, written by `discover.store` with the query's
keywords. Jobs found before it show as "(not recorded)". The column is added with an `ALTER TABLE` in the
connect-time migration, guarded by a column check, as other added columns are.

### Small samples

A rate whose denominator is below 5 shows "–" and the row or step is greyed; counts always show. A note
under the range picker says so once.

### Implementation notes

- `track.stats()` is rewritten to return `funnel` (steps with counts and reasons), `weekly` and `by`
  (dimension → rows); `/api/stats` and `jobbot stats` follow. The CLI prints the funnel and one breakdown
  (`--by source` by default).
- Charts are CSS bars and a small inline SVG per weekly chart, no chart library. Colours, labels and
  accessibility follow the dataviz skill; every chart has its numbers as text too.

## 5. Errors

- A stage that raises: `stage_end` with "failed" and an `error` event; the run goes on.
- A task that fails: the run's `outcome` is `error`, its `error` text shows in red at the end of the log
  and in the collapsed line; the toast stays.
- Losing `jobbot serve`: the existing "Cannot reach jobbot serve" toast; the console keeps what it had.
- Writing an event fails (disk, locked database): logged, the run goes on; the console shows the task's
  in-memory events.

## 6. Testing

Backend (pytest, with `tests/fakes.py`):

- Each stage emits the expected `stage_start`, `item` and `stage_end` events with a recording reporter.
- `runner.run` emits around a failing stage and continues.
- The database reporter writes `runs` and `run_log`; retention deletes old runs; the event cap holds;
  an unfinished run reads as interrupted.
- CLI `run` prints events and records a run with `trigger` cli or schedule.
- `/api/runs`, `/api/runs/{id}`, `/api/task` with events.
- Stats: funnel counts and reasons, weekly buckets, each breakdown dimension, the small-sample rule,
  `job_sources.query` written and migrated.

Frontend: `npm run lint` and `npm run build`, then a pass with the browse tool at 1440 and 390 px
widths over each segment, Stats, Settings, the console collapsed, expanded, during a run and with a
decision waiting.

## 7. Delivery

1. **Run log** — `progress.py`, the stage calls, `runs`/`run_log`, CLI output and trigger, `/api/runs`,
   the console with history, the Run menu (in today's header, which PR 2 then rewrites); remove the Run
   panel and Brief (page and `/api/brief`). Live table refresh and row marks come here too, since they
   read the run's events.
2. **One-page Applications** — top bar and tabs, segments, the Sent grouped table, the email banner and
   dialog; remove the sidebar, Interviews, Emails and the KPI cards. Until PR 3, the Stats tab shows
   today's Stats page.
3. **Stats** — the new `track.stats()`, `/api/stats`, `jobbot stats`, `job_sources.query`, the page.
