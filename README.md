# jobbot

Personal job-search automation: find postings across platforms, score them, tailor a CV from your own
facts, and fill applications, sending each only after you confirm.

## Setup

```bash
uv sync
uv run jobbot init        # creates config/*.yaml from the examples, and the database
```

Edit `config/settings.yaml` (searches, platforms, thresholds) and `config/facts.yaml` (the only things
a CV or answer may claim). Personal config and runtime data are git-ignored.

Model calls go through your claude or codex CLI subscription; no API key is needed.

## Commands

| Command | What it does |
|---|---|
| `jobbot status` | Applications per status |
| `jobbot discover` | Find postings on every enabled platform |
| `jobbot enrich` | Full descriptions, apply links, ATS detection, closed postings |
| `jobbot score` | Score and gate jobs |
| `jobbot draft` | Tailor CVs from your facts |
| `jobbot review` | Mark drafts ready or skipped |
| `jobbot apply` | Fill ready applications; send after confirmation (`--dry-run` by default) |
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
