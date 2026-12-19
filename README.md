# jobbot

Personal job-search automation that runs on your own machine. It finds postings across platforms,
scores them against what you want, tailors a CV from your own facts, fills the applications, and
reads the replies. Nothing is sent until you confirm it.

- **Your subscription, no API keys.** Model calls go through your `claude` (or `codex`) CLI, within
  daily limits you set.
- **No invented facts.** Every tailored CV is checked against your master CVs and profile. Skills,
  numbers and employers that are not yours fail the check.
- **You send.** Applying is a dry run by default. With sending turned on, every form still waits for
  your click on the dashboard.
- **Local and private.** Config, sessions, the database and the CVs stay on this computer and out of
  git.

## How it works

```
discover → enrich → score → draft → (you review) → cover → apply (you confirm) → track ← Gmail
```

| Stage | What happens |
|---|---|
| discover | Finds postings: the LinkedIn guest API, Indeed (via JobSpy), Greenhouse, Lever and Ashby boards, Workday tenants, and other career pages |
| enrich | Fetches full descriptions and apply links, detects the ATS, and drops closed postings |
| score | Scores each job 0-100 against your preferences, gates out weak fits and likely ghost jobs, and picks a master CV |
| draft | Tailors that master to the job, checks it for fabrication, and prints a PDF |
| review | You read each draft next to the job and mark it ready or skip |
| cover | Writes a cover letter for each ready application |
| apply | Checks the posting is still open, then fills the form (LinkedIn Easy Apply, email drafts, or any other form through a browser agent) and stops at the send button for you |
| track | Reads new recruiting emails from Gmail and updates the applications they are about, marks long-silent applications ghosted, and lists follow-ups |

After each run jobbot writes a **brief**: what is waiting for you, what changed, and the model calls
it used.

## Requirements

- macOS or Linux. The daily run uses launchd on macOS and prints a crontab line elsewhere.
- Python 3.12+ and [uv](https://docs.astral.sh/uv/).
- Node 20+, to build the dashboard.
- The [Claude Code](https://claude.com/claude-code) CLI signed in to your subscription, or the Codex CLI.

## Getting started

### 1. Install

```bash
git clone https://github.com/ucfyao/jobbot && cd jobbot
uv sync
uv run patchright install chromium          # the browser that fills forms (install it first)
uv run playwright install chromium          # headless browser for reading pages and printing PDFs
(cd webapp && npm install && npm run build) # the dashboard; again after each update
uv run jobbot init                          # config/*.yaml from the examples, and the database
```

### 2. Open the dashboard

```bash
uv run jobbot serve        # http://127.0.0.1:8420
```

The first page shows a **setup checklist**. Each step has a button that takes you to where it is done.

### 3. Tell jobbot about you

Fill these in on Settings → Files, by hand, or by asking Claude after `jobbot install-skills` (see [Working with Claude](#working-with-claude)):

| File | What goes in it |
|---|---|
| `config/profile.yaml` | Contact details, work rights, the skills a CV may list, and the names and numbers it must keep. **Required.** |
| `config/masters/*.md` | Your master CVs in Markdown, one per kind of role (for example fullstack or backend). jobbot tailors from these and never adds to them. **At least one is required.** |
| `config/preferences.md` | The jobs you want and don't want, in plain words. Scoring reads it. |
| `config/settings.yaml` | Searches (keywords and locations), platforms, score threshold, models per stage, daily call limits, and Gmail options. Most of it is also on Settings → Search, Sources and Pipeline as forms. |
| `config/employers.yaml` | Companies to watch directly: Greenhouse, Lever, Ashby, Workday or plain career pages |
| `config/answers.yaml` | Standard answers for application forms (notice period, salary, visa and similar) |
| `config/cover_template.md` | Optional cover letter template |

Every setting has a default, and the example files explain each one. When you have finished
editing, check the config:

```bash
uv run jobbot config check   # loads every file as jobbot does and reports what would fail
```

The dashboard shows config errors in a red banner, and Run and Apply refuse to start until they are
fixed. When the master CVs disagree with each other or with the profile, `score` and `draft` warn
you. Fixing them is up to you.

### 4. First run

On the dashboard, click **Run** and then Run stages. From the terminal:

```bash
uv run jobbot run            # discover enrich score draft track
```

The first run takes a while: it scores every new job and tailors CVs for the good ones, within the
daily limits set on Settings → Pipeline.

### 5. Review, then apply

1. **Applications → To review:** open each draft to see the tailored CV next to the job, the score
   reasons and any risk flags. Mark it **Ready** (R) or **Skip** (S); J and K move between drafts.
   Ready applications get a cover letter.
2. **Run → Apply to ready applications:** a **dry run** fills each form and stops at the send button,
   so you can check what it would send. Turn on **Send after I confirm** to send for real. Each form
   then waits for your click, with a screenshot of the filled page. Forms jobbot cannot finish are
   listed under **Needs you**.

### 6. Sign-ins (optional)

Searching needs no sign-in. Applying on a platform does. On Settings → Accounts, click Sign in: a
browser window opens, you sign in yourself, and jobbot keeps the session. It never sees your password.

```bash
uv run jobbot login linkedin   # or seek, indeed
```

### 7. Track replies from Gmail (optional)

jobbot reads recruiting emails (read-only) and updates the matching application to received, replied,
interview, offer or rejected.

- When it is sure (95% or more by default, `mail.auto_confidence`), it changes the status at once.
  You can undo that on the **Emails** page.
- Anything less waits on the Emails page for you to confirm.

Setup, once:

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable the
   **Gmail API**.
2. Under Google Auth Platform, set up the consent screen as **External** and add your own address as
   a test user.
3. Create an OAuth client of type **Desktop app** and download its JSON.
4. On Settings → Accounts → Gmail, paste the JSON and click **Connect Gmail**. In the browser tab that
   opens, allow read access. Google calls the app unverified: it is your own, so continue.

From the terminal instead: `uv run jobbot login gmail --client client.json`.

Notes:

- While the app stays in testing mode, Google asks you to connect again every 7 days. jobbot says so
  when the access expires.
- The client JSON and the token are kept in `data/profiles/` (readable only by you), never in the
  config files.
- Once connected, every `track` stage reads new email. `jobbot mail` (or **Read now** on the Emails
  page) reads it on demand.

### 8. Daily run (optional)

On Settings → Accounts → Daily run, pick a time and click Turn on. From the terminal:
`uv run jobbot schedule install --at 08:00`.

Every day it runs discover, enrich, score, draft and track (including Gmail), then writes the brief. It
never sends an application. Your part is to review the new drafts and click apply.

On macOS, if jobbot lives in a protected folder (Desktop, Documents or Downloads), give its Python
**Full Disk Access**. The dashboard shows which file. Without it the scheduled run cannot read the
folder.

## Working with Claude

`uv run jobbot install-skills` links the Claude Code skills in `skills/` into `~/.claude/skills`:

| Skill | Use it to |
|---|---|
| `jobbot` | Run stages, see status, review, apply |
| `jobbot-add` | Add a posting from a link or pasted text |
| `jobbot-facts` | Fill in or fix your profile and master CVs from your old CVs |
| `jobbot-plugin` | Teach the form agent about a site it struggles with |

The config stays in plain files, so the dashboard and Claude edit the same thing. After an edit by
hand or by Claude, run `jobbot config check`.

## Commands

| Command | What it does |
|---|---|
| `jobbot init` | Create the config from the examples, and the database |
| `jobbot serve` | Open the local dashboard on http://127.0.0.1:8420 (`--no-open` to skip opening the browser) |
| `jobbot status` | Count applications per status |
| `jobbot run [stages]` | Run stages in order. The default is discover enrich score draft track; `all` adds cover. A stage that hits the quota or the subscription limit skips the model stages left. Stops before any stage if the config has errors. Writes the brief at the end |
| `jobbot discover` / `enrich` / `score` / `draft` / `cover` | Run one stage |
| `jobbot review` | List drafts; `--ready` / `--skip` them |
| `jobbot apply` | Fill ready applications. `--dry-run` is the default; with sending on, each send asks you first |
| `jobbot track` | Read Gmail when connected, mark silent applications ghosted, and list follow-ups. `--replied`, `--interview`, `--rejected`, `--offer` and `--submitted` record news by hand |
| `jobbot mail` | Read new recruiting emails now |
| `jobbot add` | Add a posting by hand, from a link or text |
| `jobbot login <platform>` | Sign in to linkedin, seek or indeed and keep the session. `gmail [--client file.json]` allows read-only Gmail access instead |
| `jobbot stats [--days N]` | Show the funnel, and answer and interview rates by platform, ATS and score band |
| `jobbot config check` | Report what in the config would fail |
| `jobbot schedule install --at HH:MM` | Run daily via launchd (`status`, `remove`); off macOS it prints a crontab line |
| `jobbot install-skills` | Link the Claude Code skills into `~/.claude/skills` |

Run every command as `uv run jobbot …`, or activate `.venv` first.

## Where things live

| Path | What |
|---|---|
| `config/` | Your config. Only the `*.example.*` files are in git. Saves from the dashboard keep YAML comments and leave a `.bak` |
| `data/jobbot.db` | Jobs, applications, their history, emails read, and model calls |
| `data/output/` | Tailored CVs and cover letters (PDF and Markdown) |
| `data/profiles/` | Browser sessions and the Gmail client and token |
| `data/brief.md` | The latest brief |

`JOBBOT_CONFIG_DIR` and `JOBBOT_DATA_DIR` point jobbot elsewhere, for example to try things on a
copy.

## Layout

```
src/jobbot/
  domain/    models, state machine, fingerprint
  db/        SQLite schema and repository (all SQL)
  sources/   one module per platform -> RawJob
  pipeline/  stages: discover, enrich, score, draft, cover, track; runner
  llm/       claude / codex CLI providers, quota, cache, prompts
  facts/     fact bank and traceability checks
  browser/   Chrome, per-platform profiles, sign-in
  apply/     appliers: easy_apply, email, agent; answers; submit
  mcp/       jobbot-browser MCP server: tools, guard, watchdog, site plugins
  mail/      Gmail: OAuth, search, routing emails to applications
  render/    CV and cover letter PDF
  server/    dashboard API, config editing, setup checklist
webapp/      dashboard frontend (React, shadcn/ui, Tailwind)
skills/      Claude Code skills
```

## Development

```bash
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run pyright
cd webapp && npm run lint && npm run build   # npm run dev serves it on :5173 against jobbot serve
```

To run end to end on real postings, dry run only (it uses your config, your subscription and a real
browser; nothing is sent):

```bash
JOBBOT_E2E_URLS="https://jobs.ashbyhq.com/... https://jobs.lever.co/..." uv run pytest -m live tests/e2e -s
```
