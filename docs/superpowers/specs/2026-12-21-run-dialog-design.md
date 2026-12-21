# Run dialog: choose the steps, configure them in one place, stop a run

Date: 2026-12-21. Status: design agreed in brainstorming; this document awaits review.

## Why

- Which steps run cannot be remembered: "Run stages…" starts from the defaults on every page load, and
  the daily run's steps can only be changed from the CLI.
- A run cannot be limited to chosen applications. "Write the letter" on one application starts the
  `cover` stage for every application that waits for a letter (up to 20).
- A full run breaks in two places: a CV waits for Ready, and applying is a separate task.
- A run cannot be stopped.
- What a run does is configured in Settings (Job search, Advanced, Integrations), away from Run.

## Decisions

1. **Run opens a dialog; it never starts anything itself.** Steps on the left, the chosen step's settings
   on the right, one start button.
2. **Run owns everything about running**: what, how and when. Settings keeps who you are, sign-ins and the
   files. No setting has a form in both.
3. **Settings otherwise stays as it is**: same names, layout and forms. The Job search tab goes, the daily
   run leaves Integrations, and the forms leave Advanced (its file editor stays).
4. A person confirms every send by default. Sending without asking stays off until turned on.
5. A run can be stopped at any time, except while an application is being sent.
6. The daily run never applies.

Out of scope: named presets, running steps in parallel, more than one schedule, resuming a stopped run
(the next run picks up what still waits), forms for `notify`, `server`, `data_dir` and the CLI paths
(file only, as today).

## 1. Steps

| Step | Stages | Works on |
|---|---|---|
| Find jobs | `discover`, `enrich` | the searches and sites that are on |
| Score | `score` | read postings with a description |
| Write CV | `draft` | scored |
| Approve CV | `approve` (new) | drafted |
| Cover letter | `cover` | ready, with no letter |
| Apply | `apply` | ready, posting still open |
| Check replies | `track` | Gmail and sent applications |

Steps always run in this order. An unticked step does not run: its applications wait.

**`approve`** moves a drafted application to ready when its latest score is at least
`gate.approve_min_score` and it has no risk flags. The others stay in To review, each with a log line saying
why. It calls no model. `approve` joins `STAGE_ORDER`, but `jobbot run all` leaves it out: today `all`
approves nothing, and that must not change without the person asking. `jobbot run approve` works.

**`apply`** joins runs started from the dashboard only. `resolve()` keeps refusing it for `jobbot run` and
for the schedule.

## 2. The dialog

The header has one button, `Run…`. While a task goes it is replaced by the progress ("Score 3/12", which
opens the run log, or the amber "1 waiting for you") and, apart from it, a `Stop` button.

- **Left**: the seven steps, each with a checkbox, its name and what waits ("3 to score"), and All / None.
  Under them, "For every run": Daily run, Models.
- **Right**: the selected step's settings. Less used ones sit under "More".
- **Footer**: the ticked steps in order, and `Run N steps`. It is disabled when nothing is ticked, when Find
  jobs is ticked with no search or no site on, and when the config has errors (listed at the top with "Open
  the files", as in today's menu). A subscription limit reached today is shown at the top too.
- Starting closes the dialog and opens the run console.
- Below 700 px the list and the settings are two views, with a back button.
- Built from the existing Dialog, Checkbox, Switch, Select and Input. Colours, font and spacing are the
  dashboard's own.

**Ticks are for runs started here.** They are kept in localStorage (`jobbot-run`) with the dry-run choice,
and never change the daily run. First-time ticks: all but Approve CV and Apply.

**Settings are saved for every run**, as soon as they change. A number is a select of common values plus
"Custom…", which turns into a number field: Enter or leaving it saves, Esc cancels, a value out of range is
moved to the nearest allowed one and the toast says so. A value from the file that is not in the list is
added to it. Deleting a search offers Undo in the toast. An edit made while a run goes applies from the
next run.

### Settings by step

| Step | Shown | Under More |
|---|---|---|
| Find jobs | searches (on/off, title, place, remote, add, delete), sites on/off, companies followed (boards, Workday, career pages), `max_age_days` ("LinkedIn and Indeed only"), `max_per_query` | `exclude_*`, places to keep and drop, blocked sites, `discover` and `enrich` calls a day |
| Score | `match_threshold`, `drop_high_ghost_risk`, `baseline_master` | CLI, model, calls a day |
| Write CV | `max_drafts_per_run`, `validation_mode` | `max_retries`; CLI, model and calls for `draft` and `judge` |
| Approve CV | `approve_min_score` (disabled while unticked), "Review them" (opens To review) | |
| Cover letter | "Write it as soon as I mark a CV Ready" | CLI, model, calls a day |
| Apply | applications per run; ask me then send / dry run; send without asking | `agent_max_steps`; CLI, model and calls for `apply` and `answer` |
| Check replies | `follow_up_days`, `ghost_days`, `mail.search_days` | `mail.auto_confidence`, `mail.max_messages`, `mail` calls a day |
| Models | default CLI, time limit per call | |
| Daily run | on/off, time, its own steps (no Apply) | |

"Calls a day" shows today's count beside the cap, replacing the line in today's Run menu. "Read Gmail" in
that menu goes too: tick only Check replies.

**Send without asking** is `submit.auto_submit`. Turning it on asks first, in the pane, naming the score and
saying that a sent application cannot be taken back. While on, the pane shows `auto_min_score`, and the step
says "Sends 85 and up without asking". If `auto_require_no_risk_flags` is false in the file, the text says
that applications with warnings are sent too. A dry run never sends, whatever this is set to.

**Daily run** keeps the launchd mechanism, its Full Disk Access notice, and the crontab line off macOS. Any
change reinstalls the job. Unlike other settings, this pane has a Save button, so that ticking four steps
installs once. A job installed with no named stages shows the default stages.

### New config keys

| Key | Default | Use |
|---|---|---|
| `search.queries[].enabled` | `true` | A search that is off is not run, and its place is not accepted by `location_filter()` |
| `gate.approve_min_score` | `85` (0–100) | `approve` |
| `draft.cover_on_ready` | `true` | Whether marking a CV Ready writes its letter at once, as today |
| `submit.max_per_run` | `5` (1–50) | Applications per dashboard run, replacing the menu's "At most" |

All have defaults, so existing files load unchanged.

## 3. Chosen applications

With rows selected in the list, the selection bar gains `Run step ▾`: Score, Write CV, Write cover letter,
Apply, each with "2 of 4", and disabled when none of the selected waits for it. In To review the bar keeps
Skip and Ready only.

- `JobSummary` gains `waiting_for: list[str]`, worked out from the same conditions as `repo.pending`, so the
  browser does not repeat those rules. Score covers a posting not read yet: the request then names `enrich`
  and `score`.
- `repo.pending(only=…)` takes a set of ids. `enrich`, `score`, `draft`, `cover` and `apply` pass it on.
- With chosen applications the per-run limits do not apply; the daily call caps do.
- An application that no longer waits when the run reaches it is left alone.
- "Write the letter", "Dry run" and "Apply" on an open application use the same request with its one id,
  which fixes the first of these writing everyone's letters.

## 4. Stopping

`Stop` acts at once, with no confirmation: nothing finished is lost and the rest still waits.

| When | What happens |
|---|---|
| Finding, reading, scoring, writing | The current item is dropped and stays where it was. A model call already made may still count towards today's cap. |
| Filling a form, or waiting for the person | The browser closes and the application returns to ready. |
| From the moment a send is approved | That application is finished and recorded first, then the run stops. |

- `Task.stop()` sets `stopping` and cancels the task's coroutine on its own loop. Once `decide()` in
  `pipeline/apply.py` returns True, the application is marked as sending and cancellation waits until it has
  been settled. This covers sends approved by the person and by the auto-submit rule.
- `CancelledError` is not an `Exception`, so two places must handle it: `run_process` (`llm/cli_base.py`)
  kills the CLI and waits for it, and `_apply` moves a `filling` application back to ready. Both re-raise.
- An Indeed search runs in a thread that cannot be interrupted, so the run ends when that request does. The
  button reads "Stopping…" until then.
- The run is recorded as `stopped`, with the summary "Stopped by you" and what finished. Stopping does not
  send the brief to the notification channels.
- Stop works for every kind of dashboard task, sign-ins and redrafts included.

## 5. API

- `POST /api/runs` takes `stages`, `application_ids` (optional) and `dry_run` (used by `apply`, default
  true). Ids with `discover`, `approve` or `track` are refused (422). It replaces `POST /api/apply`, whose
  ask-before-send handling moves into the shared work function.
- `POST /api/task/stop` returns the task; 409 when nothing runs. A second call changes nothing.
  `TaskState` gains `stopping`.
- `PATCH /api/config/values` takes a file name and `{path: value}`, for example
  `{"gate.match_threshold": 73}`. It reads the file, sets only those paths, validates, and writes once, under
  a lock. It keeps comments, as `update_sections` does. Of `submit`, only `auto_submit`, `auto_min_score`
  and `max_per_run` may be set. A list is replaced whole.
- `Overview` gains `waiting: dict[stage, int]`.

A run that includes `apply` is one task and one history entry. `apply()` ends its own stage today, and
`runner.run` ends it again, so that call moves to the callers. The run uses the settings read when it
started.

### Settings saved over newer ones

Known issue: a form sends whole sections as they were when the page opened, so it undoes edits made
elsewhere since. The dialog reads the config each time it opens and sends only what changed. The Profile
form moves to the same endpoint and sends only its changed fields. `PUT /api/config/sections` is then unused
and removed.

## 6. Settings

| Tab | Change |
|---|---|
| Profile | None to see (it saves changed fields only) |
| Job search | Removed; its forms move to Find jobs |
| Integrations | Daily run moves out; sign-ins and Gmail stay |
| Advanced | The forms move out; the file editor stays |

The file editor can still open `settings.yaml`: it is the way to repair a file no form can load. A
remembered `search` tab opens Profile. Setup checklist items for searches, the first run and the schedule
open the dialog at the right pane.

## 7. Errors

- A refused value: the message shows under its field, which goes back to the saved value.
- The config cannot be loaded: the panes are replaced by the errors and "Open the files".
- Another task is running: the server answers 409 as today, shown as a toast.
- One step fails: the later ones still run, as today.
- A daily limit is reached: that stage stops alone; the others go on.

## 8. Testing

Backend (pytest, `tests/fakes.py`):

- `approve`: at, above and below the score; with flags; not part of `all`.
- `enabled: false` searches are skipped and their places not accepted; an old file loads.
- Chosen ids reach each stage and nothing else is touched; limits as in §3.
- Stop while scoring, while filling, while a decision waits, and while sending: the status after each, the
  run's outcome, and that a send in progress is recorded.
- `run_process` leaves no process behind when cancelled.
- A dry run with `auto_submit` on sends nothing.
- `PATCH /api/config/values`: only the named paths change, comments stay, an edit made in between survives,
  paths that are not allowed are refused.
- `apply` is refused by `jobbot run` and the schedule.

Frontend: `npm run lint` and `npm run build`, then the browse tool at 1440 and 390 px, light and dark: every
pane, Custom…, the auto-send confirmation, a run with a decision, Stop, `Run step`, and the three Settings
tabs. Runs that are tested use fake data and dry run, never a real send.

## 9. Delivery

1. **Engine**: `approve`, the new keys, chosen ids, `apply` inside a run, stop, `waiting`, the config
   endpoint. The current menu keeps working: `/api/apply` and `/api/config/sections` stay until PR 2.
2. **Dialog and Settings**, together so that no setting is missing or doubled in between: the dialog,
   `Stop`, `Run step`, the Settings changes, removal of the old menu and the two old endpoints, README and
   its screenshots.
