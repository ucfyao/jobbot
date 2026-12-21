import type { JobDetail } from '@/api/types'
import { sortAnswers } from '@/lib/answers'
import { coverHasGap, LETTER_GAP, mustFix } from '@/lib/flags'

/** What goes to the company. Each is opened from its row in the brief, over the whole pane. */
export type Material = 'cv' | 'letter' | 'answers'

/** Whether the last go at the form filled it and sent nothing. */
export const wasTried = (job: JobDetail) => ['dry_run', 'declined'].includes(job.tries[0]?.result)

export const hasLetter = (job: JobDetail) => Boolean(job.cover_text || job.has_cover)

/** Ready in every part but the person's word: then Apply is the next thing. */
export const canApply = (job: JobDetail) => job.status === 'ready' && !job.closed && hasLetter(job) && !coverHasGap(job) && wasTried(job)

export interface MaterialRow {
  id: Material
  title: string
  state: string
  done?: boolean // false: nothing waits for the person, but it is not complete either
  todo: boolean // something in it waits for the person
  action: 'open' | 'edit' | 'write' | 'dry run' | null // edit: open it ready to type; write and dry run start a run
  button: string
}

const FILLED = ['dry_run', 'declined', 'submitted', 'unconfirmed']

const count = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`

/** One row for each thing that goes out: how far it is, and the one thing to do with it. */
export function materialRows(job: JobDetail): MaterialRow[] {
  const rows: MaterialRow[] = []
  const editable = ['drafted', 'ready', 'needs_manual', 'blocked'].includes(job.status) && !job.closed
  const ready = job.status === 'ready' && !job.closed
  if (job.has_cv) {
    const fix = editable ? mustFix(job.risk_flags).filter((flag) => flag !== LETTER_GAP).length : 0
    rows.push({ id: 'cv', title: 'CV', state: fix ? count(fix, 'thing to fix', 'things to fix') : 'Tailored to this job', todo: fix > 0, action: 'open', button: fix ? 'Fix' : 'View' })
  }
  if (hasLetter(job)) {
    const gap = editable && coverHasGap(job)
    rows.push({ id: 'letter', title: 'Cover letter', state: gap ? 'One gap only you can fill in' : 'Written', todo: gap, action: gap ? 'edit' : 'open', button: gap ? 'Fill in' : 'View' })
  } else if (ready) rows.push({ id: 'letter', title: 'Cover letter', state: 'Not written yet', todo: true, action: 'write', button: 'Write it' })
  else if (job.status === 'drafted') rows.push({ id: 'letter', title: 'Cover letter', state: 'Written once you say it is ready', todo: false, action: null, button: '' })
  const last = job.tries[0]
  if (ready && !wasTried(job)) rows.push({ id: 'answers', title: 'Form answers', state: last ? 'The last try did not fill the form' : 'Not filled yet. A dry run sends nothing', todo: true, action: 'dry run', button: last ? 'Try again' : 'Dry run' })
  else if (last && (last.answers.length || last.has_screenshot)) {
    const check = ready ? sortAnswers(last).check.length : 0
    rows.push({ id: 'answers', title: 'Form answers', state: check ? count(check, 'answer to check', 'answers to check') : FILLED.includes(last.result) ? 'Filled in' : 'The form was left unfinished', done: FILLED.includes(last.result), todo: check > 0, action: 'open', button: check ? 'Check' : 'View' })
  }
  return rows
}
