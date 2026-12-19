---
name: jobbot-add
description: Add a job posting to jobbot by hand — from a link, or a JD pasted from email, a referral, WeChat/Xiaohongshu or a screenshot. Triggers: "add this job", "track this posting", "here's a JD", "a friend referred me to X", pasting a job link or description and asking to apply or draft for it.
---

# jobbot-add — postings found outside the sources

```bash
JOBBOT_HOME="$(cd "$(readlink -f ~/.claude/skills/jobbot-add)/../.." && pwd)"
jb() { uv run --project "$JOBBOT_HOME" jobbot "$@"; }
```

1. **A link**: `jb add "<url>"`. Known boards and ATS pages (LinkedIn, Greenhouse, Lever, Ashby,
   Workday…) are read on their own. If it answers that it needs details, add them as below.
2. **Text only** (email, chat, screenshot): extract the title, company, location and the full
   description as written — do not summarise or improve it — then:
   ```bash
   jb add - --title "<title>" --company "<company>" --location "<location>" --url "<link if any>" <<'JD'
   <the description, verbatim>
   JD
   ```
   For a screenshot, transcribe the text first and show it to the person before adding.
3. Report the job id. To go on: `jb run score draft` scores and drafts it (the person reviews with
   `jb review`). A referral contact or note goes to the person, not into the description.

Never invent a field the source does not give; ask instead. A posting already known is reported as such.
