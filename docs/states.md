# Application states

Every job jobbot knows has one application, and every application has one of 12 statuses. This page says
what each one means in a job search, how an application gets there and leaves, what can be taken back,
and what the dashboard shows. Where the code and this page disagree, the code is right.

## Principles

1. **A status is where the application stands, not what happens to it.** It changes only when a step is
   done for good (scored, a CV written, sent, an answer came, no answer for long) or when you decide
   (apply, skip, back to Matched, I applied, It was not sent, an undo).
2. **Only rules make a status.** Two situations with the same rules (where they may go, who may move them,
   what can be taken back) are one status. What differs between them is a fact kept beside it:

   | Fact | Where | Shown as |
   |---|---|---|
   | jobbot has the form open | `applications.filling_since`, while a run is going | "Filling in the form…"; nothing can be changed |
   | jobbot could not fill the form | the latest try in `apply_runs` (`result = blocked`) | **Could not fill**, with the reason |
   | the send was not confirmed | `applications.confirmed = 0` | **No confirmation** |
   | the interview round | `applications.round` | Screening, Assessment, Interviews, Final round |

   Doing work by hand (editing a CV or a letter, making the CV again, trying the form again) is not a
   status change either.
3. **A status word says what is true, never what to do.** The buttons say what to do. No word has "you"
   in it.
4. **One place for each rule.** `src/jobbot/domain/state.py` holds who may move what, what each move needs,
   what can be taken back, the words and the lists. `db/repo.py: _set_status` is the only writer of a
   status, always with its event. The dashboard reads the words and lists from `/api/states`, and each
   application comes with `moves` (where you may move it now), `decisions` (which of your decisions it is
   open to), `undo`, `can_edit` and `can_redraft`: it shows only those.

## At a glance

| Status | The page says | List | What it means |
|---|---|---|---|
| `discovered` | Getting ready | All | Found; not scored yet |
| `scored` | Getting ready | All | A match by its score; its CV is not written yet |
| `gated_out` | Not a match | All | Scored too low, or likely not a real opening |
| `drafted` | Matched | Matched | A CV was made for it: yours to decide |
| `ready` | Applying | Applying | You chose to apply; not sent yet |
| `submitted` | Applied | Applied | Sent (Send pressed, or you applied yourself) |
| `replied` | Replied | Applied | They wrote back; no interview yet |
| `interview` | Interview, or its round | Applied | In interviews |
| `offer` | Offer | Applied | An offer came |
| `rejected` | Rejected | Applied | They said no |
| `ghosted` | No reply | Applied | No answer within `track.ghost_days` |
| `skipped` | Skipped | under Matched, folded | Taken out by you, or its posting closed |

## The way through

```mermaid
flowchart TD
  discovered -->|scored| scored
  scored -->|too low, or likely fake| gated_out
  gated_out -->|you: Apply anyway| scored
  scored -->|CV written| drafted
  drafted -->|you: Apply, or draft.skip_review| ready
  ready -->|you: Back to Matched| drafted
  ready -->|Send pressed, or a receipt email| submitted
  ready -->|you: I applied| submitted
  submitted -->|you: It was not sent; or the page showed nothing went| ready
  submitted --> replied
  submitted --> interview
  replied --> interview
  submitted --> offer
  replied --> offer
  interview --> offer
  submitted --> rejected
  replied --> rejected
  interview --> rejected
  submitted -->|silent for track.ghost_days| ghosted
  ghosted --> replied
  ghosted --> interview
  ghosted --> rejected
```

Not drawn: **Skip**, from `discovered`, `scored`, `drafted` and `ready` by you, and from `ready` by jobbot
(a closed posting, or *Skip this job* at its form). **Undo** goes against an arrow (see below).

## Who moves what

| Move | You | jobbot |
|---|---|---|
| discovered → scored; scored → drafted or not a match | | ✓ |
| not a match → scored (Apply anyway) | ✓ | |
| drafted → ready | ✓ Apply | ✓ a new CV, with `draft.skip_review`; `jobbot run approve_cvs` |
| ready → drafted (Back to Matched) | ✓ | |
| ready → submitted | ✓ I applied | ✓ Send pressed; a sure receipt email |
| submitted → ready | ✓ It was not sent | ✓ the page showed nothing went |
| news: replied, interview, offer, rejected | ✓ | ✓ from a sure email |
| submitted → ghosted | | ✓ the track step |
| → skipped | ✓ | ✓ closed posting, Skip at the form |

On top of the table:

- **A CV first.** Nothing enters `ready` without a tailored CV.
- **Back to ready only unconfirmed.** `submitted → ready` is allowed only while the send was not
  confirmed: a confirmed send stays sent.
- **Hands off an open form.** While jobbot has an application's form open, you cannot move it or edit its
  CV and letter: a change now would lose what was sent. A run counts as going when the dashboard runs
  one, or when a terminal or scheduled run started less than 6 hours ago has not finished.
- **Decisions by name.** Each of your decisions (`state.DECISIONS`) is made from certain statuses: Apply
  from Matched, Back to Matched from Applying, Apply anyway from Not a match, It was not sent from Applied, Skip
  from any status before sending. Apply on a selection that holds a sent application never puts it back.

## On the page

Every application shows the same five steps, in the same words as the lists:

```
Matched ─ Applying ─ Applied ─ Interview ─ Offer
```

- The step it stands at is filled; the steps before it are done, with the date it got there.
- What happened at a step is written under it: *Replied* under Applied, the round under Interview,
  *No confirmation* under Applied.
- One that ended stops at its step in red, with why under it: *Rejected* or *No reply* where it was,
  *Skipped* or *Not a match* under Matched (or Applying, when it was skipped there).
- The lists are the first three steps: *Matched*, *Applying*, and *Applied* for everything sent. Every row
  carries the word of its status.
- Under the steps is only what they cannot say: why a form could not be filled, why it was skipped,
  that a send was not confirmed.

## Each status

### `discovered` · Getting ready
- **Gets here:** a search finds a posting it has not seen; *Add job*; `jobbot add`.
- **Waits for:** the posting to be read, then scoring. A job without a description waits until you paste
  one. A closed job is not scored.
- **Leaves:** to `scored`; to `skipped` (Skip).
- **You see:** "Nothing to do yet." and **Skip**.

### `scored` · Getting ready
- **Gets here:** scoring, or **Apply anyway**.
- **Leaves:** to `gated_out` right after scoring when the score is below `gate.match_threshold` (or the
  ghost risk is high and `gate.drop_high_ghost_risk` is on); to `drafted` when its CV is written; to
  `skipped`.
- **You see:** "Nothing to do yet." or "Making the CV…", and **Skip**.

### `gated_out` · Not a match
- **Leaves:** to `scored` with **Apply anyway**; its CV is written then.
- **You see:** why, and **Apply anyway**.

### `drafted` · Matched
- **Leaves:** to `ready` with **Apply** (key **R**, the selection bar, `jobbot review --ready`), which also
  has its cover letter written when `draft.cover_on_ready` is on and its calls a day are not Off; to
  `ready` as its CV is written, when `draft.skip_review` is on, the score is high enough and there is
  nothing to check;
  to `skipped` with **Skip** (key **S**).
- **Undo:** Apply offers **Undo**, which takes it back to Matched.
- **You see:** the CV beside the job, **Edit**, **Regenerate**, **Skip**, **Apply**.

### `ready` · Applying
You chose to apply and nothing has gone yet. The button at the top right is the next thing to do: write
the letter, finish an edit, fix the CV, fill the gap in the letter, then **Fill in the form** (or **Fill
in and send** under *Auto-submit high scores*).

- **Tries at the form** do not change the status. Each is kept in `apply_runs`:
  - a dry run, or **Don't send**: still Applying.
  - an error (a crash, the quota reached before Send): still Applying; the next run tries again.
  - a form jobbot could not fill (a captcha, a sign-in wall, a question only you can answer, no link,
    a site you apply to yourself, a site it cannot fill): still Applying, marked **Could not fill** with
    the reason. The daily run does not try it again; **Let jobbot try again** in the **⋯** menu does. The
    bar offers what you need to apply yourself: the CV, the letter to copy, **Open the form**, **I applied**.
- **Leaves:**
  - to `submitted` the moment Send is pressed (by you on the **Form** tab, or by *Auto-submit high scores*),
    recorded before the click, so that nothing can fill it in a second time;
  - to `submitted` with **I applied**, or when a receipt email jobbot is sure about comes;
  - to `skipped` when the posting is found closed right before the form, with **Skip this job** at the
    form, or with **Skip**;
  - to `drafted` with **Back to Matched**.
- **Regenerate** makes the CV again and keeps the status; the old letter goes and is written again.
- **Undo:** Back to Matched, a skip and an *I applied* can be taken back.

### `submitted` · Applied
- **Confirmation.** A send jobbot made is unconfirmed until the page confirms it, a receipt email comes,
  you press **It was sent**, or any answer comes. Unconfirmed, it is marked **No confirmation** and the
  bar says to look for an email from them; **It was not sent** in the **⋯** menu puts it back to
  Applying. An application you recorded with **I applied** is confirmed.
- **Leaves:** to `replied`, `interview`, `offer` or `rejected` (you, or an email); to `ghosted` after
  `track.ghost_days` without an answer; to `ready` only while unconfirmed.
- **Undo:** an *I applied*, or one an email recorded, while it is the latest change. jobbot's own send
  is not undone: **It was not sent** says so instead.
- **You see:** **They replied**,
  **Interview ▾**, **Offer**, **Rejected**.

### `replied` · Replied
They wrote back and it is not an interview yet. Leaves to `interview`, `offer` or `rejected`.

### `interview` · Interview
- **The round** is a fact beside the status: picking one from **Interview ▾** records the interview in
  that round, and **Other round ▾** moves it. An interview from an email or `jobbot track` has no round
  and shows as Interviews.
- **Leaves:** to `offer` or `rejected`.
- **Undo:** back to where it was, while the interview is the latest change. A round change after it does
  not stand in the way.

### `offer` · Offer, `rejected` · Rejected
The ends of the way. A mistake can be taken back while it is the latest change.

### `ghosted` · No reply
Only jobbot marks it, from `submitted`, once `track.ghost_days` have passed. Leaves to `replied`,
`interview` or `rejected` when an answer comes after all. It is not undone.

### `skipped` · Skipped
Under *Matched*, folded under **Skipped**. Leaves only by taking the skip back (**Undo skip**, **Unskip**),
to the status it had. The CV and the letter are kept.

## Taking a change back

`state.undo_target` decides, from the latest event that changed the status (events that kept it, such as
an edit or a new round, do not count). It can be taken back when:

1. it led to a skip, to Matched, or to a sent status other than `ghosted`; and
2. you made it, or it was a skip, or an email made it.

The undo is recorded as a change of yours and is not undone itself.

| What | Where |
|---|---|
| A skip | the row it leaves, the toast, the Skipped fold, **Undo skip**, **Unskip** |
| Apply from Matched, Back to Matched | the toast |
| News you recorded (*I applied*, a round, *Offer*, *Rejected*) | the toast |
| A change an email made | Applications → *Applied* → **Emails** → Recent |

## Emails

The track step and **Read now** read recruiting email when Gmail is connected (`mail/sync.py`).

- An email can be about an application that is `ready`, `submitted`, `replied`, `interview` or
  `ghosted`.
- It means one of: application received, replied, interview, offer, rejected, or nothing new.
- A receipt confirms a send. For one still Applying it moves it to Applied; for one already further
  along it only confirms.
- When jobbot is sure enough (`mail.auto_confidence`) and its rules allow the move, the status changes and
  the email is linked to it. Anything else waits under **N emails to confirm**, where your choice is made
  under your rules.

## Where it is written

| What | File |
|---|---|
| Rules, decisions, undo, words, lists | `src/jobbot/domain/state.py` |
| Writing a status, the form lock, confirming a send | `src/jobbot/db/repo.py` |
| What each stage takes (a form that could not be filled waits) | `src/jobbot/db/repo.py` (`_PENDING_SQL`) |
| A send and its outcome | `src/jobbot/pipeline/apply.py` |
| Emails | `src/jobbot/mail/sync.py`, `src/jobbot/mail/inbox.py` |
| No reply and follow-ups | `src/jobbot/pipeline/track.py` |
| Interview lanes and rounds | `src/jobbot/pipeline/board.py` |
| The dashboard's words and lists | read from `/api/states` (`webapp/src/lib/states.ts`) |

A database from before these statuses is not migrated: jobbot refuses to open it and says to move it away.

## Not done yet

- News about an application not yet recorded as sent (an interview email for one still Applying) is
  refused, even when you confirm the email.
- You cannot record *I applied* from Matched, Skipped or Not a match, go from *No reply* straight to an
  offer, or record that you withdrew.
- A posting found closed stays closed even when it is listed again.
- A CV made again while you record *I applied* replaces the CV that was sent.
- Stats count changes that were taken back.
