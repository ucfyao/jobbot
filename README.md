# jobbot

Personal job-search automation: find postings across platforms, score them, tailor a CV from your own
facts, and fill applications, sending each only after you confirm.

## Setup

```bash
uv sync
uv run jobbot init        # creates config/*.yaml from the examples, and the database
uv run patchright install chromium   # the browser that fills forms (install it before the next one)
uv run playwright install chromium   # headless browser for reading pages and printing PDFs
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
| `jobbot run` | Run stages in order |
| `jobbot add` | Add a posting by hand |
| `jobbot login <platform>` | Sign in by hand and keep the session |
| `jobbot serve` | Local dashboard |
| `jobbot stats` | Funnel and response rates |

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
webapp/      dashboard frontend
skills/      Claude Code skills
```

## Development

```bash
uv run pytest
uv run ruff check . && uv run ruff format --check .
uv run pyright
```
