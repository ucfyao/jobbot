# jobbot

Personal job-search automation: find postings across platforms, score them, tailor a CV from your own
facts, and fill applications, sending each only after you confirm.

## Setup

```bash
uv sync
uv run jobbot init        # creates config/*.yaml from the examples, and the database
uv run patchright install chromium   # the browser that fills forms (install it before the next one)
uv run playwright install chromium   # headless browser for reading pages and printing PDFs
cd webapp && npm install && npm run build   # the dashboard (Node 20+), once and after updates
```

Edit `config/settings.yaml` (searches, platforms, thresholds), `config/profile.yaml` (contact details,
work rights, the skills a CV may list, the names and numbers it must keep), `config/preferences.md`
(what jobs you want) and put your master CVs in `config/masters/*.md`. Personal config and runtime data
are git-ignored. When masters disagree with each other or with the profile, `score` and `draft` say so:
fixing them is up to you.

Model calls go through your claude or codex CLI subscription; no API key is needed.

## Commands

| Command | What it does |
|---|---|
| `jobbot status` | Applications per status |
| `jobbot discover` | Find postings on every enabled platform |
| `jobbot enrich` | Full descriptions, apply links, ATS detection, closed postings |
| `jobbot score` | Score and gate jobs, pick a master CV per job |
| `jobbot draft` | Tailor the chosen master to each job, validate it, check it for fabrication, print a PDF |
| `jobbot review` | List drafts; `--ready` / `--skip` them (ready ones get a cover letter) |
| `jobbot cover` | Cover letters for ready applications that have none |
| `jobbot apply` | Check the posting is open, then fill ready applications: LinkedIn Easy Apply, email drafts, and any other form through the form agent (claude/codex driving the `jobbot-browser` MCP tools). The model never sends: jobbot does, after you confirm (`--dry-run` by default) |
| `jobbot run [stages]` | Run stages in order (default: discover enrich score draft track; `all` adds cover). A stage that hits the quota or the subscription limit skips the model stages left. Then writes the brief (`notify` in settings: a Markdown file, optionally a macOS notification or any command that reads it on stdin) |
| `jobbot track` | Enter news (`--replied`, `--interview`, `--rejected`, `--offer`, `--submitted` by hand); marks applications silent for `ghost_days` ghosted; lists follow-ups |
| `jobbot add` | Add a posting by hand |
| `jobbot login <platform>` | Sign in by hand and keep the session; `jobbot login gmail [--client client.json]` allows read-only Gmail access instead |
| `jobbot mail` | Read new recruiting emails and update the applications they are about (also done by `track` when Gmail is connected) |
| `jobbot serve` | Local dashboard on http://127.0.0.1:8420: review drafts with the CV, flags and score reasons; record news; start a run; apply, where every send waits for your click on the page (dry run unless you tick "send after I confirm"); stats and the latest brief; settings: search, sources, models and limits as forms, and every config file (profile, answers, master CVs) in an editor. Saves are checked before writing, keep YAML comments and leave a `.bak`; add a job by link or pasted text; see which sign-ins are saved and sign in again; turn the daily run on or off (asks before installing) |
| `jobbot stats [--days N]` | Funnel; answer and interview rates by platform, ATS and score band |
| `jobbot config check` | Load every config file as jobbot does (settings, employers, sites, profile, answers, masters, plugins) and report what would fail; run it after editing one by hand or with Claude |
| `jobbot schedule install --at 08:00` | Run `jobbot run` daily via launchd (`status`, `remove`); off macOS it prints a crontab line |
| `jobbot install-skills` | Link the Claude Code skills in `skills/` into `~/.claude/skills` |

## Layout

```
src/jobbot/
  domain/    models, state machine, fingerprint
  db/        SQLite migrations and repository (all SQL)
  sources/   one module per platform -> RawJob
  pipeline/  stages: discover, enrich, score, draft, cover, track
  llm/       claude / codex CLI providers, quota, cache, prompts
  facts/     fact bank and traceability checks
  browser/   Chrome, per-platform profiles, login
  apply/     appliers: easy_apply, email, agent; answers; submit
  mcp/       jobbot-browser MCP server: tools, guard, watchdog, site plugins
  render/    CV and cover letter PDF
  server/    dashboard API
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

End to end on real postings, dry run only (uses your config, your subscription and a real browser;
nothing is sent):

```bash
JOBBOT_E2E_URLS="https://jobs.ashbyhq.com/... https://jobs.lever.co/..." uv run pytest -m live tests/e2e -s
```
