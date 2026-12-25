---
name: jobbot-facts
description: Maintain the facts jobbot writes CVs from — config/profile.yaml (contact, work rights, availability, skills boundary, what a CV must keep), the master CVs in config/masters/, answers.yaml (fixed form answers) and preferences.md. Triggers: "update my profile", "add a skill/certification/job to my CV facts", "change my notice period / visa status / salary answer", "my masters disagree", "jobbot master warnings".
---

# jobbot-facts — the source of truth for every CV and form

```bash
JOBBOT_HOME="$(cd "$(readlink -f ~/.claude/skills/jobbot-facts)/../.." && pwd)"
CONFIG="${JOBBOT_CONFIG_DIR:-$JOBBOT_HOME/config}"
```

| File | Holds |
|---|---|
| `$CONFIG/profile.yaml` | first and last name, email, phone (country code and number apart), location, optional address, work authorization and sponsorship, availability (the notice period: only here, not in answers.yaml). Optional: education level, `skills_boundary` (real skills the masters leave out), `resume_facts` (companies, projects, school and numbers every CV must keep) |
| `$CONFIG/masters/*.md` | one master CV per direction; every experience, skill, metric and date in a tailored CV comes from one of them |
| `$CONFIG/settings.yaml` | only `search.queries[].master` matters here: the master CV (file name without .md) that the jobs of a search are scored with |
| `$CONFIG/answers.yaml` | fixed answers to form questions (`match` keywords → `answer`; `sensitive: true` ones are never inferred), optional `account_password` for ATS accounts |
| `$CONFIG/preferences.md` | what the person wants and avoids, used when scoring |

A new setup starts from empty files (`jobbot init`): every value is the person's to give. To start from a
CV they hand you, draft profile.yaml, one master CV and preferences.md from it only — leave a field empty
rather than guess — show the result, and save on their yes. The comments in each file explain its
fields; their examples are formats, never values to copy. The person can also upload the CV as a PDF on
Settings → About you, which does the same.

Rules:
- Only the person supplies facts. Write what they say; never add a metric, date, employer, title or
  certification they did not give. Ask when something is unclear.
- A change to a fact goes into every master that states it, the same way. jobbot prints
  "masters disagree" warnings before score/draft; fix the master or profile.yaml as the person decides —
  do not pick for them.
- A skill the person can pick up for a job may be listed in a tailored CV, but only a skill in a master
  counts as experience. A new skill goes in the masters; `skills_boundary` is for one the person wants listed
  but not in a master.
- Keep `answers.yaml` honest: salary, visa and sponsorship answers come from the person.
- Show the diff and get a yes before saving. The config folder is the person's private data: never
  commit it or send it anywhere.
- After saving, run `uv run --project "$JOBBOT_HOME" jobbot config check`. It loads every file the way
  jobbot does; on a ✗ line, fix what you wrote before saying you are done. ○ lines are details still
  missing: ask the person for them, do not invent them. `?` lines are masters that disagree with the
  profile: tell the person.
- The dashboard's Settings page edits these same files. If the person says it is open with unsaved
  changes, ask them to save or discard there first, so neither edit overwrites the other.

The "masters disagree" warnings show again on the next `jobbot run`, score or draft if anything still differs.
