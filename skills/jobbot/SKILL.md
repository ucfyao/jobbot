---
name: jobbot
description: Drive the jobbot job-search CLI in plain words — status, today's new jobs, run the pipeline, review drafts, apply (dry run by default), track replies, stats, schedule, sign in to a platform. Triggers: "jobbot", "job search status", "what's new today", "run the pipeline", "review drafts", "mark 12 ready/skip", "apply to the ready ones", "I got a reply/interview/rejection from X", "job stats", "schedule jobbot".
---

# jobbot — the CLI in plain words

Translate the request into jobbot commands. Do not reimplement anything: the CLI holds all logic.

## Find the project (before every command)

This skill is a symlink into the jobbot repository (`jobbot install-skills`):

```bash
JOBBOT_HOME="$(cd "$(readlink -f ~/.claude/skills/jobbot)/../.." && pwd)"
jb() { uv run --project "$JOBBOT_HOME" jobbot "$@"; }
```

## Commands

| Request | Command |
|---|---|
| status, what waits for me | `jb status`, then read the brief (`notify.brief_path`, default `$JOBBOT_HOME/data/brief.md`) |
| run the pipeline / today's jobs | `jb run` (find_jobs read_postings score_jobs tailor_cvs check_replies); one stage: `jb run score_jobs`; `jb run approve_cvs` marks every waiting high score with no risk flags ready (only when asked) |
| new postings only | `jb discover` (`-s linkedin` for one source) |
| show drafts to review | `jb review` |
| mark ready / skip | `jb review --ready 12 --ready 14 --skip 15` (ready ones get a cover letter) |
| apply | `jb apply` — a dry run: forms are filled, nothing is sent |
| apply for real | `jb apply --live` — only when the person asks in this message; it asks before each send |
| sign in | `jb login linkedin` (seek, indeed, gmail) — a visible browser; the person signs in |
| a reply / interview / rejection / offer | `jb track --replied 12` (`--interview`, `--rejected`, `--offer`, `--submitted` for one sent by hand) |
| follow-ups | `jb track` |
| stats | `jb stats` or `jb stats --days 7` for the weekly brief |
| schedule | `jb schedule install --at 08:00`, `jb schedule status`, `jb schedule remove` |
| change a setting (search terms, excluded titles, sites, companies, score threshold, models, daily caps) | edit `$JOBBOT_HOME/config/settings.yaml` (`employers.yaml` for company boards) with the person's yes, then `jb config check` |
| is the config right | `jb config check` |

Application ids come from `jb review`, `jb track` and the brief. If the person names a company instead
of an id, find the id there first and confirm when more than one matches.

## Guard rails

- Never pass `--live` unless the person asked to send in the current message. Never answer the send
  prompt for them.
- Model calls are capped per stage per day (`stages` in settings.yaml). When a run says "stopped early",
  report it; do not rerun to get around it.
- Settings change in the files under `config/` (or `$JOBBOT_CONFIG_DIR`), the same ones the dashboard's
  Settings page and Run edit. Show the change before saving, keep the file's comments, and run
  `jb config check` after: fix any ✗ line before saying it is done. Leave `submit.auto_submit` alone
  unless the person asks for it in this message.
- For a posting found elsewhere (email, referral, social media) use the jobbot-add skill; for the
  profile and master CVs, jobbot-facts; when the form agent fails on a site, jobbot-plugin.
