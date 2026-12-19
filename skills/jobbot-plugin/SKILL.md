---
name: jobbot-plugin
description: Write or fix a site plugin for jobbot's form agent from a failed application's trace — when an ATS form got stuck, blocked or filled wrongly. Triggers: "the agent got stuck on <site>", "write a plugin for <ATS>", "why did application 12 fail", "fix the Workday/iCIMS/Lever form filling".
---

# jobbot-plugin — teach the form agent a site

```bash
JOBBOT_HOME="$(cd "$(readlink -f ~/.claude/skills/jobbot-plugin)/../.." && pwd)"
DATA="${JOBBOT_DATA_DIR:-$JOBBOT_HOME/data}"
CONFIG="${JOBBOT_CONFIG_DIR:-$JOBBOT_HOME/config}"
```

1. **Read the failure.** `$DATA/traces/<application id>/agent-<time>/` holds `trace.jsonl` (every tool
   call and its answer), `result-*.json` (what the agent reported) and screenshots. Find the step where
   it went wrong: a field it could not set, a control it could not find, a loop, a wrong page.
2. **Read the current plugin**, if any: bundled ones are in `$JOBBOT_HOME/src/jobbot/mcp/plugins/`,
   the person's own in `$CONFIG/plugins/` (same file name wins).
3. **Write the plugin** to `$CONFIG/plugins/<site>.md`:
   ```markdown
   ---
   name: <site>
   hosts: [<host the form is on>, ...]
   apply_path: /apply        # only when the posting's link is not the form itself
   ---
   Plain instructions for the agent: where the form starts, stable selectors for the fields that
   failed, how its lists and uploads work, the send control's selector, what the confirmation page says.
   ```
   Say only what the trace shows. Use the tool names the agent has: browser_snapshot, browser_click,
   browser_click_at, browser_type, browser_select_option, browser_upload_files, browser_press_key,
   browser_read_text, browser_read_html, browser_box, browser_scroll_into_view, browser_navigate,
   browser_wait. There is no script tool. Never tell the agent to press the send control, sign in with
   another account, or leave the site.
4. **Check that it loads**: `uv run --project "$JOBBOT_HOME" jobbot config check` (a ✗ line names
   the plugin and what is wrong with its front matter).
5. **Check it** with a dry run (`jobbot apply` sends nothing without `--live`): with the person's yes,
   put the application back to ready (`jobbot review --ready <id>`), run
   `uv run --project "$JOBBOT_HOME" jobbot apply --limit 1` — it takes the oldest ready application, so
   check that this is the one — and read the new trace.
