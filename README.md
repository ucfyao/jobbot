<div align="center">

# jobbot

**A job search that runs on your own machine. It finds the roles, tailors a CV for each from your real
experience, fills the applications, and tracks the replies. It sends nothing without your click.**

[![CI](https://github.com/ucfyao/jobbot/actions/workflows/ci.yml/badge.svg)](https://github.com/ucfyao/jobbot/actions/workflows/ci.yml)
![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776ab)
![Node 20+](https://img.shields.io/badge/node-20%2B-3c873a)
![macOS · Linux](https://img.shields.io/badge/runs%20on-macOS%20%7C%20Linux-555)
![No API key](https://img.shields.io/badge/models-your%20Claude%20%2F%20Codex%20subscription-d97757)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Setup guide](#setup-guide) ·
[Running](#running) · [Daily use](#daily-use) · [Commands](#commands) · [FAQ](#faq--troubleshooting) · [Development](#development)

<img src="docs/images/review.png" width="900" alt="Reviewing a tailored application: score, reasons, history and the job description, with Ready and Skip">

</div>

## Why jobbot

Applying well takes a CV tailored to each role, and a form filled in for each one. jobbot does that
work and leaves the decisions to you:

- **It runs on your subscription, with no API keys.** Every model call goes through the `claude` (or
  `codex`) CLI you already pay for, within daily limits you set per stage.
- **It invents no experience.** Each tailored CV is checked against your master CVs and profile. A
  number, employer, school or project that is not yours fails the check, and the draft is retried or
  flagged. To get you more interviews, it may add a tool the job asks for that you could pick up
  quickly (Kubernetes if you know Docker) to the skills list, never to past work, and it flags each
  one for you in review.
- **You send.** Applying is a dry run by default: the form is filled and stops at the submit button.
  With sending turned on, each application still waits for your click on the dashboard.
- **It is local and private.** Your config, browser sessions, database and CVs stay on your computer,
  out of git, and are sent to no server of ours.
- **It shows its work.** Every application keeps its history: why it scored what it did, which master
  it was tailored from, what was filled in each form, and a screenshot of the filled form.

## Features

| | |
|---|---|
| **Discover** | LinkedIn (guest API, no sign-in), Indeed via [JobSpy](https://github.com/speedyapply/JobSpy), Greenhouse, Lever and Ashby boards, Workday tenants, and any careers page. Filters by title, company, location and description terms, and drops jobs you have already seen |
| **Score** | Scores each job 0-100 against your own preferences in plain words, flags likely ghost jobs, and picks the best of your master CVs for it |
| **Tailor** | Rewrites the chosen master for the job, checks it for fabrication, and prints a clean PDF. Writes a cover letter for each application you approve |
| **Apply** | LinkedIn Easy Apply, email applications, and any other ATS form through a browser agent that drives a real Chrome. Standard answers come from your `answers.yaml`. Closed postings are skipped before anything is filled |
| **Track** | Reads replies from Gmail (read-only) and moves applications to received, interview, offer or rejected. Sure answers apply at once and can be undone; the rest wait for you. Marks silent applications ghosted and lists follow-ups |
| **Dashboard** | One page for your applications (new, applying, applied, all) with keyboard shortcuts, a live run log with the history of every run, stats (a funnel from found to offer with why jobs stopped, a weekly trend, and a breakdown by source, ATS, score, master CV, location, work mode or search), and settings forms, each of which also opens as the text of its file |
| **Schedule** | A daily run through launchd (or cron) that finds, scores and tailors, reads email, and leaves you a brief |
| **Claude Code skills** | Lets you drive it in plain words: "what's new today", "mark 12 ready", "fix my profile from this old CV" |

<table>
<tr>
<td width="50%"><img src="docs/images/applications.png" alt="The applications page: lists for what is new, what you are applying to and what was sent"></td>
<td width="50%"><img src="docs/images/run.png" alt="The run log: each stage and job as it happens, and the history of runs"></td>
</tr>
<tr>
<td><img src="docs/images/run-dialog.png" alt="The Run dialog: steps on the left, their settings on the right"></td>
<td><img src="docs/images/dry-run.png" alt="A dry run: an Ashby form filled by the agent, stopped at Submit"></td>
</tr>
</table>

## How it works

```mermaid
flowchart LR
    D[Find jobs] --> E[Read postings] --> S[Score jobs] --> T[Tailor CVs]
    T --> R{{you review}}
    R -- ready --> C[Write cover letters] --> A[Apply to jobs<br/>dry run or<br/>send on your click]
    R -- skip --> X[skipped]
    A --> K[Check replies]
    G[(Gmail)] -. replies .-> K
```

| Stage | What happens | Model |
|---|---|---|
| `find_jobs` | Finds postings on every enabled platform and filters them | only for plain careers pages |
| `read_postings` | Full descriptions and apply links, ATS detection, closed postings | only when a page needs it |
| `score_jobs` | A 0-100 fit score with reasons, a ghost-job check, and the master CV to tailor from | 1 call per job |
| `tailor_cvs` | A tailored CV, validated and checked for fabrication, as text and PDF | about 2-3 calls per CV |
| your review | You mark each draft ready or skip. With *Skip review for high scores* on, a new CV with a high score and nothing to check is approved as it is written. `approve_cvs`, only when named, does that for the CVs already waiting | none |
| `write_cover_letters` | A cover letter for each approved application that has none, after the CVs and before the forms | 1 call each |
| `apply_to_jobs` | Checks the posting is open, fills the form, stops at submit | a few calls per form |
| `check_replies` | Reads Gmail, marks silent applications ghosted, lists follow-ups | 1 call per new email |

Everywhere on the page and in the history, a stage goes by its name in words: *Score jobs* is `score_jobs`.

Each stage stops at its own daily cap (**Settings → Models and limits**), and the stages after it go on with theirs;
what is left carries over to the next run, and the run's summary says how many still wait. When a
subscription's limit is reached, the stages that use that program stop until it resets, and those on the
other program go on. Jobs you add by hand go
first. After them, enriching and scoring take the newest postings and tailoring the highest scores. After every run, and after every apply, jobbot writes a **brief**: what
waits for you, what changed, and how many calls it used. It goes where `notify` says: a file, a macOS
notification, any command. In the dashboard, the run log docked at the bottom shows each run as it
happens, stage by stage and job by job, and keeps every run for 90 days, the scheduled and CLI ones
included. `jobbot run` and `jobbot apply` print the same lines in the terminal.

## Quick start

You need macOS, Linux or Windows 10/11 (natively: no WSL), Python 3.12+ with [uv](https://docs.astral.sh/uv/),
Node 20.19+ or 22.12+ (for the dashboard build), and the [Claude Code](https://claude.com/claude-code)
CLI signed in (or the Codex CLI).

```bash
git clone https://github.com/ucfyao/jobbot && cd jobbot
uv sync
uv run patchright install chromium           # the browser that fills forms
uv run playwright install chromium           # a headless browser for reading pages and printing PDFs (after patchright)
(cd webapp && npm install && npm run build)  # the dashboard
uv run jobbot init                           # empty config files to fill in, and the database
uv run jobbot serve                          # prints the address and opens it: http://127.0.0.1:8420
```

On Windows, run the same in PowerShell; only the dashboard line differs:

```powershell
git clone https://github.com/ucfyao/jobbot; cd jobbot
uv sync
uv run patchright install chromium
uv run playwright install chromium
cd webapp; npm install; npm run build; cd ..
uv run jobbot init
uv run jobbot serve
```

Install Claude Code on Windows with its native installer (it needs Git for Windows), so that `claude`
is a program jobbot can start.

Install the two browsers one after the other, patchright first: they share one browser folder, and
patchright's install removes the browser Playwright uses. `serve --no-open` starts the dashboard without
opening a browser tab. Setting jobbot up with an AI coding agent? Point it at [AGENTS.md](AGENTS.md).

`init` writes empty config files: jobbot knows nothing about you until you fill them in. Open the
dashboard and follow the setup list on the first page, or the [setup guide](#setup-guide) below. Until
the details a step needs are in, that step does not start: the Run dialog lists what is missing and
where to fill it in, and `jobbot config check` prints the same list.

Once they are in, a run uses your subscription and can find a lot: often 100 to 200 postings for a few
searches. For a first look, set lower caps, under **Settings → Models and limits** or in
`config/settings.yaml`:

| Setting | First look | Why |
|---|---|---|
| `models.score_jobs`, `calls_a_day` | 15 | one call per job |
| `models.tailor_cvs`, `calls_a_day` | 4 | one call per CV, and one more for each retry (up to 3) when a draft fails its checks |
| `models.check_cvs`, `calls_a_day` | 4 | one call per draft that passes the fact check |
| `gate.max_drafts_per_run` (Tailor CVs → *CVs per run*) | 1 | |

A first run then looks something like this (your numbers will differ):

```
Find jobs: 188 new postings
Read postings: 188 enriched
Score jobs: 15 scored: 2 a match, 13 not a match; 173 still waiting
Tailor CVs: 1 drafted, 0 with risk flags
Check replies: 0 to follow up, 0 without a reply
stopped early: Score jobs: daily cap of 15 calls reached (Score jobs)
stopped early; 1 new
```

"Stopped early" means a cap was reached, not that something failed. What is left waits for the next
run: here 173 postings to score.

> [!NOTE]
> **Nothing to review after the first run?** A job needs a score of at least 70 (Score jobs → *Minimum match score*)
> to be tailored, and with a low cap only the newest few postings are scored. The caps count calls per
> day, so to try again today raise the score cap (say to 30), open **Run** and tick only *Score* and
> *Tailor CVs*; each run scores the next postings in line. Or lower the threshold, or let
> tomorrow's run go on.

## Setup guide

### 1. Your facts

jobbot tailors only from what you give it. Open **Settings → About you** and upload your CV as a PDF:
jobbot reads it into a master CV and fills in the contact details it found, for you to check and save. Your
name, email and phone are required; add your work rights too, as scoring and forms use them. A CV you add later fills in only the details that are still empty. Nothing here is saved before you press
**Save**, and a save has an **Undo**; in **Run** a change is saved at once, longer texts
apart. Longer texts are Markdown, edited as they will look. Open a CV to see it as a PDF, in the look of the
tailored CVs jobs get; the buttons beside its name edit it, open it full size or delete it. For a new
version, upload it as another CV and delete the old one.
The `?` beside a name says what it is for; the files say the same in their comments.

Reading a CV is one model call, and sends the CV to the model you use with jobbot. `codex` takes no PDF:
paste the text instead. A Word file can be saved as a PDF first.

One CV is enough when your roles differ only in emphasis, as each tailored CV picks what fits the job.
Add another when a kind of role rests on different jobs or projects, and choose it for that search in
**Run → Find jobs**: its jobs are then scored with that CV.

The page edits these files. The `</>` mark, here and in **Run**, shows a YAML file as text in the same
place, and a file that does not load opens there by itself at the line to fix. You can also edit them
yourself or with Claude (see [Claude Code skills](#claude-code-skills)):

| File | What goes in it | |
|---|---|---|
| `config/profile.yaml` | Your name, email and phone. Optional: links, where you live, work rights and sponsorship, notice period | **required** |
| `config/masters/*.md` | Your master CVs in Markdown, one per kind of role (for example `main.md`, or `analyst.md` and `engineer.md`). Put everything true in them; tailoring only selects and rewords | **required** |
| `config/preferences.md` | *Job preferences* in **Run → Score jobs**. The jobs you want and don't want, in plain words: roles and seniority, your field and tools, domains, where and how you work, deal-breakers. Scoring reads it | **required** |
| `config/answers.yaml` | Fixed answers for application forms (*Saved answers*: expected salary and others). Safe to leave empty: questions without an answer, sensitive ones included, are asked of you one by one | recommended |
| `config/cv_template.md` | Instructions for every tailored CV: what to always keep or leave out, spelling, length (**Run → Tailor CVs**). They cannot add what your master CV does not say. `init` does not write it | optional |
| `config/cover_template.md` | Instructions for your cover letters: structure, length, tone, what to mention (**Run → Tailor CVs**). They are not filled in like a form, and every letter ends with "Kind regards" and your name. `init` does not write it; the sparkle button there drafts one from your CV for you to edit. Without it the model picks the structure | optional |

`jobbot init` writes the YAML files and `preferences.md` with comments that explain every field, with short examples. A master CV
is plain Markdown in any layout; it must hold your name as in the profile. A common
shape:

```markdown
# Your Name

email | phone | city

## Summary
## Skills
## Work Experience
### Job title, Company (2021-06 to present, City)
- What you did, with real numbers
## Projects
## Education
```

### 2. What to search for

In **Run → Find jobs** (or `config/settings.yaml`):

- **Where you look for work:** a country, and optionally a state or region and a city. With none set, the
  address in your details is used. Every search is made there; postings elsewhere are left out unless they are remote. Indeed is searched in
  that country when it has an Indeed site there (most do; a run says so when not). LinkedIn reads the
  place as written; the job-board filter matches the parts as written, so a posting that says "NY" is not
  matched by "New York": add such spellings to `search.keep_places`.
- **Job titles:** one search each, for example "Registered Nurse" or "Data Analyst". A search can name its
  own city and, when you have several CVs, the one its jobs are scored with. Click a search to edit it; untick it to keep it without using it. The sparkle button suggests a few
  titles from your CVs, in one model call, for you to tick; each search you add finds more jobs to score.
- **Job sites:** LinkedIn and Indeed, on or off.
- **Followed companies:** Greenhouse, Lever and Ashby board names, Workday tenants, or any careers page URL.
  Every one listed is searched. They are kept in `config/employers.yaml`.
- **Date posted** (LinkedIn and Indeed) and **Jobs per search**, from each site. Pick a common value or type your own.
- **Excluded titles, companies and description terms:** a job that holds one of these words is left out. Only these leave a company out: one job
  of it that was not a match does not hide its next one.

In `config/settings.yaml` only (`</>` opens it there): places to keep or drop.

### 3. Models and limits

The defaults work. In **Run**, each under the step it belongs to:

- *Job preferences*, in plain words, which every job is scored against with your CV, and the *Minimum match score*
  (Score jobs). The sparkle button there drafts it from your CVs and searches, in one model call, for you to edit
  and save; add your deal-breakers yourself, as it never guesses them. A title or company you never want is better left out in Find jobs: it is then not scored at all.
- How many CVs to tailor per run, and your instructions for them (Tailor CVs).
- *Add missing skills* (Tailor CVs, off by default): lets a CV list tools the job asks for that you
  have not named. Each is marked for you to check.
- What needs your yes. *Skip review for high scores* (Tailor CVs) approves a good new CV as it is written;
  CVs already waiting, and ones you moved back, stay with you. *Auto-submit high scores* (Apply to jobs) sends good
  applications. Both are off by default and use one score, and one with something to check always waits for you.
- *Write cover letters* (Tailor CVs, on by default). With it on, a run of Apply to jobs writes a missing
  letter first, and leaves the application in *Applying* when it cannot be written. With the limit of
  *Write cover letters* set to Off under **Settings → Models and limits**, Apply does not wait for one.
- Sites you apply on yourself (Apply to jobs): their jobs are found and scored all the same, and the form is handed to you.
- The password for job sites that need an account (Apply to jobs).

Tailor CVs and Apply to jobs say so when the calls a day are fewer than what you ask of one run. A step whose calls are
off or used up says so beside its name.

**Settings → Models and limits** has the program (`claude` or `codex`), the model and the calls a day of every task, the default model that the others follow, how much of
your subscriptions is used and when they reset, and the calls and tokens of the last 14 days. Failed calls and
retries count too. Start low, and raise the calls a day once you have seen what a run uses. jobbot keeps when each
call was made, its model, its tokens and how it ended, for 90 days, and never what was asked or answered.

Every call follows the default model, Claude's sonnet to begin with, but for Tailor CVs, which has opus. A model of the
other program is passed over: the call then goes to the default model.

### 4. Check it

```bash
uv run jobbot config check
```

✗ lines are errors in a file; ○ lines are details still to fill in, each with where to fill it in. A run,
including the daily one, does not start until both are clear, and the brief says why.

This loads every file as a run would, and reports the exact field or line at fault. The dashboard
shows the same errors in a red banner, and **Run and Apply refuse to start until they are fixed**, so
a scheduled run never fails halfway. When your master CVs disagree with each other or with the
profile, jobbot warns you without blocking.

### 5. Sign-ins (to apply on a platform)

Searching needs no sign-in. Applying through LinkedIn Easy Apply, SEEK or Indeed does. Open Settings →
Integrations → **Sign in**: a browser window opens, you sign in yourself, and jobbot keeps the session
cookies. It never sees your password.

```bash
uv run jobbot login linkedin     # or: seek, indeed
```

Forms on company sites (Greenhouse, Lever, Ashby, Workday and others) need no sign-in.

### 6. Gmail (to track replies)

<details>
<summary>Connect Gmail with your own Google Cloud OAuth client (about 5 minutes, once)</summary>

jobbot reads Gmail **read-only** (`gmail.readonly`), using an OAuth client that you own. No third
party ever holds your access.

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and enable the
   **Gmail API**.
2. Under **Google Auth Platform**, set up the consent screen as **External**, and add your own address
   as a **test user**.
3. Under **Clients**, create an OAuth client of type **Desktop app** and download its JSON.
4. In Settings → Integrations, paste the JSON and click **Connect Gmail**. In the browser tab that
   opens, allow access. Google warns that the app is unverified: it is your own, so continue.

From a terminal instead: `uv run jobbot login gmail --client ~/Downloads/client_secret_….json`.

- The client and the token are stored in `data/profiles/` (mode 0600), never in `config/`.
- **Disconnect** revokes the token at Google.
- While the app is in testing mode, Google asks you to connect again every 7 days. jobbot tells you
  when that happens.

</details>

Once connected, every `track` stage looks for new recruiting email over the last 90 days and matches
each email to an application. The search terms cover the common ATS, plus SEEK, Indeed and LinkedIn.

- If the model is at least 95% sure (`mail.auto_confidence`), the status changes at once, and the
  email is recorded in the application's history. You can **undo** it from Applications → *Applied* →
  **Emails**.
- Anything less waits for you to confirm or dismiss, with the model's guess: Applications → *Applied*
  shows "N emails to confirm".

### 7. The daily run (optional)

In **Run → Daily run**, turn it on, pick a time and its steps, and click **Save**. From a terminal:

```bash
uv run jobbot schedule install --at 08:00      # status, remove
```

Every day it runs the steps you picked (from the terminal: `find_jobs`, `read_postings`, `score_jobs`, `tailor_cvs`, `check_replies`), then writes the brief. **It never
applies.** On macOS it is a launch agent. On Linux the command prints a crontab line to add; on Windows,
a PowerShell command to run once, which registers a Task Scheduler task (`jobbot schedule remove`
prints the one that takes it away). The dashboard shows the same line.
After upgrading jobbot, run `jobbot schedule install` again so the launch agent marks its runs as scheduled in the history.

> [!IMPORTANT]
> macOS protects Desktop, Documents and Downloads from background jobs. If jobbot lives in one of
> them, give its Python **Full Disk Access** (System Settings → Privacy & Security). The dashboard
> shows the exact file. Otherwise, clone jobbot somewhere else, for example `~/code/jobbot`.

## Running

**Run** opens a dialog and starts nothing by itself. Without a CV it only asks for one first. Tick the steps this run should do, from Find jobs to
Check replies; the button at the bottom runs them in order. The settings of each step are beside it and
are saved as you change them. **Check now**, in Check replies, checks for them at once, without the other steps.

- **Hands off:** tick everything and turn on *Skip review for high scores* (Tailor CVs). Good new CVs are
  approved, and *Apply to jobs* fills their forms. Each one still waits for your click before it is sent, unless you
  turn on *Auto-submit high scores*.
- **One step, or a few:** tick only those. Each takes what waits for it, whenever that was found: Score jobs first
  reads postings not read yet, and Apply to jobs first writes missing letters.
- **Chosen applications:** tick them in the *Applying* or *All* list, then **Run step**.
- **By hand:** the buttons on the open application do one thing to that one.

**Stop** ends a run where it is. An application being sent is finished first, and what was done is kept.

## Daily use

1. **Open the dashboard** (`uv run jobbot serve`). The run log at the bottom shows what the last run did.
   Every application shows the same five steps under its title, *Matched → Applying → Applied → Interview →
   Offer*, with the date it reached each one, and its buttons beside them. The lists are the first three
   steps; *Applied* holds everything sent.
2. **Review** under Applications → *Matched*. The list is on the left, with the pay, the place and why each
   scored as it did. The open one is on the right: the fit and the posting, with
   the CV beside them (on a small screen, in a tab). **Apply** (**R**) moves it to *Applying* and has its cover letter written;
   nothing is sent yet. **Skip** (**S**) drops it. Both can be undone. **J**/**K** move through the list,
   **←**/**→** through the tabs, **Space** reads on.
   - Above the CV, **Edit** changes the CV text yourself and prints the PDF again, with no model call.
     What you type is kept in the browser until you save or discard it.
   - **Regenerate** tailors it again, from another master CV if you like, with what you want changed
     ("leave out the payments line"). It is checked as before and stays where it is; its cover letter, written for the old CV, is written again.
3. **Send** under *Applying*. The filled button beside the steps is the next thing to do for that one:
   - **Fill the gap in the letter** when it has one (`[TODO: …]`). Until then the letter is left out of the form.
   - **Fill in the form**, then **Check and send**: the **Form** tab lists the answers, those that are not from
     your files first. Only **Send** there sends it.
   - The **⋯** menu has the rest: try the form without ever sending, record that you sent it yourself, go back.
   - For several, tick them and use **Run step**, or use the Apply step in **Run**. Each still waits for you.
   - A form jobbot could not fill stays here, marked **Could not fill**, with the reason and what you need to apply
     yourself: the CV, the letter to copy, the form. Then press **I applied**. jobbot does not try it again by itself;
     **Let jobbot try again** in the **⋯** menu does.
   - An application is *Applied* the moment Send is pressed. One whose page showed no confirmation is marked
     **No confirmation**: look for their email, then press **It was sent**, or **It was not sent** in the **⋯** menu.
   - Every status, and what moves it, is in [docs/states.md](docs/states.md).
4. **Track** under Applications → *Applied*. The furthest along come first (offers, interviews, replies),
   and those that are over last. Record what they answered with the buttons (**They replied**,
   **Interview ▾** with its round: Screening, Assessment, Interviews, Final round, **Offer**, **Rejected**),
   or with `jobbot track`. A reply shows under *Applied*, the round under *Interview*, and an end in red
   at the step it stopped.
   - With Gmail connected, "N emails to confirm" above the list opens what jobbot was not sure about.
   - Each application has **notes** for calls, interview questions and salary talks. The latest shows
     when you point at the note icon on its row.
5. **Stats** follow the jobs found in a range (7, 30 or 90 days, or all time) from found to offer,
   with why the rest stopped at each step (score too low, waiting for a CV, matched and waiting for you,
   could not fill the form, no reply…). Split the funnel by source, ATS, score band, master CV, location, work mode or search to see
   what leads to answers and interviews, and tune your searches and threshold.

## Claude Code skills

```bash
uv run jobbot install-skills     # links skills/ into ~/.claude/skills
```

| Skill | Ask things like |
|---|---|
| `jobbot` | "what's new today", "run the pipeline", "mark 12 ready", "apply to the ready ones (dry run)", "I got an interview from Canva" |
| `jobbot-add` | "add this job" with a link, or a description pasted from an email, a referral or a screenshot |
| `jobbot-facts` | "update my profile from this old CV", "add AWS certification", "my masters disagree" |
| `jobbot-plugin` | "the agent got stuck on this Workday form": writes a site plugin from the failed run's trace |

The config stays in plain files, so the dashboard and Claude edit the same thing. The skills that
edit config run `jobbot config check` afterwards.

## Commands

All commands run as `uv run jobbot …`, or as `jobbot …` with `.venv` activated.

| Command | What it does |
|---|---|
| `init` | Write empty config files to fill in, and the database |
| `serve [--no-open]` | Start the dashboard and print its address, http://127.0.0.1:8420 (`server.port` to change it) |
| `status` | Count applications per status |
| `run [stages…]` | Run stages in order. The default is `find_jobs read_postings score_jobs tailor_cvs check_replies`; `score_jobs` reads postings first, and `tailor_cvs` adds the letters `draft.cover_on_ready` asks for; `approve_cvs` runs only when you name it, and approves every waiting CV that scores high with nothing to check. It stops before starting if the config has errors, and writes the brief at the end |
| `discover` · `enrich` · `score` · `draft` · `cover` | Run one stage |
| `review [--ready ID…] [--skip ID…]` | List drafts, or move them on |
| `apply [--live] [--limit N]` | Fill ready applications. It is a dry run unless you pass `--live`, and `--live` asks before each send |
| `track [--replied/--interview/--rejected/--offer/--submitted ID]` | Read Gmail when it is connected, mark silent applications ghosted, and list follow-ups, or record news by hand |
| `mail` | Read new recruiting email now |
| `add URL` · `add - --title … --company …` | Add a posting by hand, from a link, or a description piped in on stdin |
| `login linkedin\|seek\|indeed\|gmail` | Sign in and keep the session. For Gmail, allow read access (`--client file.json`) |
| `stats [--days N] [--by source]` | Show the funnel of the jobs found in the last N days, with why they stopped, and a breakdown by source, ats, score, master, location, work_mode or query |
| `config check` | Report what in the config would fail, and what is still to fill in (exits 1 until both are clear) |
| `schedule install --at HH:MM` · `status` · `remove` | Manage the daily run |
| `install-skills` | Link the Claude Code skills into `~/.claude/skills` |

## Safety and privacy

- **Sending** happens only:
  - on your click on the dashboard;
  - after your yes in the terminal (`apply --live`);
  - or, if you turn on *Auto-submit high scores* in **Run → Apply to jobs** (`submit.auto_submit`, off by default), for applications
    scoring at least `auto_min_score` (85 by default) with no risk flags.

  A dry run never sends.
- **The model never sends.** The form agent fills the page through a guarded set of browser tools.
  Clicking submit is jobbot's own code, after approval.
- **No invented experience.** Tailored CVs are validated against your facts, and a separate judge
  checks for invented work, numbers or employers. Skills you have not named are not added unless
  you turn that on. Problems, such skills and the judge's notes show as risk flags in review: remove any you
  could not discuss in an interview.
- **Everything is local.** Config, sessions, CVs and the database live in `config/` and `data/`, and
  both are git-ignored. Model calls go to your own Claude or Codex CLI; Gmail
  uses your own OAuth client.
- **Be a good citizen.** jobbot reads public job pages at a human pace and uses your own sessions.
  Respect each site's terms, and apply only where you would really take the job.

## Configuration and data

| Path | What |
|---|---|
| `config/settings.yaml` | Searches, sites, threshold, models and caps per stage, apply rules, tracking, Gmail, the brief and the dashboard port. Every key has a default and a comment, shown in the file `jobbot init` writes |
| `config/employers.yaml` | Companies to watch |
| `config/profile.yaml` · `masters/` · `answers.yaml` · `preferences.md` · `cv_template.md` · `cover_template.md` | Your facts (see [Your facts](#1-your-facts)) |
| `data/jobbot.db` | SQLite database: jobs, applications and their full history, emails read, model calls |
| `data/output/<job>/` | The tailored CV (`cv.pdf` and `cv.txt`), the cover letter, and why each was written that way |
| `data/traces/` | Screenshots and logs of each form the agent filled |
| `data/profiles/` | Browser sessions, plus the Gmail client and token |
| `data/brief.md` | The latest brief. Set `notify` to also get a macOS notification, or to pipe the brief to any command, such as ntfy or Slack |

Dashboard saves are validated before writing, keep your YAML comments, and leave a `.bak`. To try
things without touching your real setup, point jobbot at copies with `JOBBOT_CONFIG_DIR=…
JOBBOT_DATA_DIR=…`.

## FAQ / troubleshooting

<details>
<summary><b>"LinkedIn jobs are waiting: run <code>jobbot login linkedin</code> first"</b></summary>

Easy Apply needs your LinkedIn session. Sign in once in Settings → Integrations. The application stays
ready in the meantime. Jobs on company sites apply without it.
</details>

<details>
<summary><b>"stopped early: daily cap of N calls reached (Tailor CVs)"</b></summary>

That is the cap working as intended. Only that stage stops; the others go on with their own caps, and
the rest carries over to the next run. Raise it in **Settings → Models and limits** if you want more per day.
Tailoring takes about 2-3 calls per CV, because of the fabrication check and its retries.
</details>

<details>
<summary><b>Run or Apply says "Fix the config first"</b></summary>

Run `uv run jobbot config check`, or look at the red banner on the dashboard. Each error names the file
and the field or line at fault.
</details>

<details>
<summary><b>The scheduled run does nothing on macOS</b></summary>

jobbot is probably in Desktop, Documents or Downloads. Give its Python Full Disk Access (the
dashboard shows which file), or move the clone elsewhere. Logs are in `~/Library/Logs/jobbot/`.
</details>

<details>
<summary><b>The form agent got stuck on a site</b></summary>

The application stays under **Applying**, marked **Could not fill**, with its reason and a trace in `data/traces/`. Finish that one by
hand, then ask Claude to write a plugin for the site from the trace (the `jobbot-plugin` skill), so the
next form on that ATS goes through.
</details>

<details>
<summary><b>"this database is from an older jobbot whose statuses are gone"</b></summary>

The statuses changed and old data is not converted. Move `data/jobbot.db` away (for example to
`data/jobbot.old.db`) and run again: jobbot starts a new database. Sign-ins in `data/profiles/` are kept.
</details>

<details>
<summary><b>Gmail says "access expired: connect it again"</b></summary>

Google drops the access of apps in testing mode after 7 days. Click **Connect again** in Settings →
Integrations. No email is missed: the next read looks back 90 days.
</details>

<details>
<summary><b>Browsers: "Executable doesn't exist" after an update</b></summary>

Install both browsers again, patchright first: `uv run patchright install chromium && uv run playwright install chromium`.
</details>

## Development

```bash
uv run pytest                                      # unit tests; add -m 'not live' for the browser tests too
uv run ruff check . && uv run ruff format --check .
uv run pyright
cd webapp && npm run lint && npm run build         # `npm run dev` serves on :5173 against `jobbot serve`
```

To run end to end on real postings (it uses your config, your subscription and a real browser, as a
dry run, so nothing is sent):

```bash
JOBBOT_E2E_URLS="https://jobs.ashbyhq.com/… https://jobs.lever.co/…" uv run pytest -m live tests/e2e -s
```

<details>
<summary>Code layout</summary>

```
src/jobbot/
  domain/    models, application state machine, stages of a run, fingerprints
  db/        SQLite schema and repository (all SQL lives here)
  sources/   one module per platform -> RawJob
  pipeline/  one module per stage of a run (domain/stages.py names them); the runner
  llm/       claude / codex CLI providers, quota, cache, versioned prompts
  facts/     fact bank and traceability checks
  browser/   Chrome, per-platform profiles, sign-in
  apply/     appliers: easy_apply, email, agent; form answers; submit
  mcp/       jobbot-browser MCP server: tools, guard, watchdog, site plugins
  mail/      Gmail: OAuth, search, routing emails to applications
  render/    CV and cover letter PDF
  server/    dashboard API, config editing, setup checklist
webapp/      dashboard (React, Vite, shadcn/ui, Tailwind)
skills/      Claude Code skills
```

</details>

## Acknowledgements

jobbot draws on ideas and code from these open-source projects:

- [ApplyPilot](https://github.com/Pickle-Pixel/ApplyPilot): tailoring with validation and a fabrication judge, filters, form agent.
- [AIHawk](https://github.com/feder-cr/Jobs_Applier_AI_Agent_AIHawk): title matching, and the liveness check before applying.
- [job-ops](https://github.com/DaKheera47/job-ops): Gmail post-application tracking, and the setup flow.
- [JobSpy](https://github.com/speedyapply/JobSpy): the Indeed scraper.

## License

No license has been chosen yet. Until a `LICENSE` file is added, all rights are reserved.
