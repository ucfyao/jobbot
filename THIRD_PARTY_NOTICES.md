# Third-party notices

jobbot adapts code and text from the projects below.

## Jobs_Applier_AI_Agent (AIHawk)

https://github.com/feder-cr/Jobs_Applier_AI_Agent — MIT License, Copyright (c) 2026 feder-cr

Used: the site plugins in `src/jobbot/mcp/plugins/*.md` (copied, with their `browser_evaluate` advice
rewritten for jobbot-browser's tools), `mcp/plugins/loader.py` (from `plugins.py`), the loop watch in
`mcp/watchdog.py` (from `apply.py`), the form-filling rules in `llm/prompts/agent_fill.md` (from
`apply.py` SYSTEM), `sources/liveness.py`, and the whole-word title matching in `sources/common.py`.

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
> associated documentation files (the "Software"), to deal in the Software without restriction,
> including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
> and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
> subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial
> portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
> LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
> NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
> WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
> SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## ApplyPilot

AGPL-3.0-only.

Adapted from it (each module's docstring names the source): discovery filters (`settings.py`,
`sources/common.py`, `pipeline/discover.py`), `sources/workday.py`, `sources/detail.py`,
`sources/smartextract.py`, the row mapping in `sources/jobspy.py`, enrichment (`pipeline/enrich.py`), the
candidate profile (`domain/models.py`, `facts/profile.py`), tailoring (`pipeline/draft.py`,
`facts/resume.py`, `llm/prompts/tailor.md`, `judge.md`), the validator and its word lists
(`facts/validate.py`), and the CV PDF layout (`render/pdf.py`). The AGPL-3.0 applies to these parts when
jobbot is distributed or offered to others over a network.
