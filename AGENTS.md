# Setting up jobbot as an AI agent

For a coding agent (Claude Code, Codex and the like) asked to install and start jobbot for a person.
jobbot runs on the person's own machine: the dashboard listens on 127.0.0.1 and sign-ins open a
visible browser, so it is not deployed to a server.

## Before you start

Check these and tell the person what is missing; do not install system tools without asking.

- macOS, Linux or Windows 10/11. On Windows, install natively in PowerShell: do not install WSL or a
  virtual machine, jobbot does not need one
- Python 3.12+ and [uv](https://docs.astral.sh/uv/) (`uv --version`)
- Node 20.19+ or 22.12+ (`node -v`): older Node fails the dashboard build
- The `claude` CLI signed in (`claude --version`), or the `codex` CLI. jobbot calls the model through
  it, on the person's subscription. Signing in is theirs to do. On Windows, Claude Code comes from its
  native installer (it needs Git for Windows).

## Install and start

Run these in order, from the folder where jobbot should live. On macOS, avoid Desktop, Documents and
Downloads if a daily run is wanted (background jobs cannot read them without Full Disk Access).

```bash
git clone https://github.com/ucfyao/jobbot && cd jobbot
uv sync
uv run patchright install chromium      # first
uv run playwright install chromium      # second, never at the same time
(cd webapp && npm install && npm run build)
uv run jobbot init                      # empty config files to fill in, and data/jobbot.db
uv run jobbot config check              # no ✗ lines; the ○ lines are the person's to fill in
uv run jobbot serve --no-open           # keeps running: start it in the background
```

- On Windows, in PowerShell, the dashboard line is `cd webapp; npm install; npm run build; cd ..`; the
  rest is the same.
- The two browser installs share one folder, and patchright's install removes the browser Playwright
  uses. Run them one after the other, patchright first.
- `serve` prints `jobbot dashboard at http://127.0.0.1:8420`. Check it with
  `curl -s http://127.0.0.1:8420/api/states`, which answers with JSON. Give the person the address.
- The port is `server.port` in `config/settings.yaml`.
- `JOBBOT_CONFIG_DIR` and `JOBBOT_DATA_DIR` move the config and data folders, for example to try it
  without touching a real setup.

## Stop and hand over

These need the person. Say what to do and wait; do not work around them.

After `init`, `jobbot config check` exits 1 and lists, as ○ lines, the details only the person can give:
name, email, phone, a master CV, preferences, the country and titles to search for. That is
expected: no run starts until they are in. Do not fill any of them with guesses or example values.

| Step | What the person does |
|---|---|
| Their facts | On Settings → About you, upload their CV (a PDF, or its text; one model call), check and save the details it fills in, and add work rights if they want. Then the country and job titles (Run → Find jobs) and their job preferences (Run → Score jobs). The files behind the page are `config/profile.yaml`, `config/preferences.md` and `config/masters/`. You may also draft them from a CV they give you, with the `jobbot-facts` skill (`uv run jobbot install-skills`), but only from what they give you, and they confirm before you save |
| Platform sign-ins | `uv run jobbot login linkedin` (or `seek`, `indeed`), or Settings → Integrations. A browser opens and they sign in themselves. Needed only to apply on those platforms |
| Gmail | Their own Google Cloud OAuth client (README → Setup guide → Gmail). Needed only to track replies |
| Daily run | `uv run jobbot schedule install --at 08:00`. macOS installs it, and needs Full Disk Access for jobbot's Python if it lives in a protected folder. Linux prints a crontab line and Windows a PowerShell command: show it to the person, and run it only if they ask |

Then run `uv run jobbot config check` again: it prints "config ok" once nothing is missing, or names the
exact field, line or detail still at fault.

## Do not

- Start a run (`jobbot run`, **Run**) without asking: it uses the person's model subscription, and a run
  with a few searches often finds 100 to 200 postings. Suggest the low first-look caps in the README first.
- Apply or send anything. `jobbot apply` asks before each send; leave those answers to the person.
- Read, print or commit `config/`, `data/` or `data/profiles/`: they
  hold the person's details, sessions and tokens. Git already ignores them.
- Open an old database: one from before the current statuses is refused. Move `data/jobbot.db` aside
  and run `jobbot init` again; old data is not converted.

## Working on the code

```bash
uv run pytest                  # -m 'not live' adds the browser tests of the apply flow (CI runs them)
uv run ruff check . && uv run ruff format --check .
uv run pyright
cd webapp && npm run lint && npm run build
```

Statuses and what may change them live only in `src/jobbot/domain/state.py`; see `docs/states.md`.
