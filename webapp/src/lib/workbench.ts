import type { Decision, JobDetail, Status } from '@/api/types'
import { coverHasGap, LETTER_GAP, mustFix } from '@/lib/flags'

/** The parts of an open application: the job, then each thing that goes to the company. */
export type TabId = 'job' | 'cv' | 'letter' | 'form'

export interface Tab {
  id: TabId
  title: string
  mark?: string // what waits for the person in it
}

/** What is known about an application beside its stored state. */
export interface Now {
  unsaved: { cv: boolean; letter: boolean } // being written, not saved
  stage: string | null // the step a run is doing with it
  check: Decision | null // its form is filled and waits to be sent
  sending: boolean
  sendsItself: boolean // Send without asking is on, and covers it
}

export const STUCK: Status[] = ['needs_manual', 'blocked']
export const FILLING: Status[] = ['filling', 'awaiting_submit']

/** Its form was being filled when jobbot was stopped: nothing will move it on, so the server lets the person. */
export const isInterrupted = (job: JobDetail) => FILLING.includes(job.status) && job.moves.length > 0

export const hasLetter = (job: JobDetail) => Boolean(job.cover_text || job.has_cover)

const cvFixes = (job: JobDetail) => mustFix(job.risk_flags).filter((flag) => flag !== LETTER_GAP) // the letter's own tab says it

export function tabsOf(job: JobDetail, now: Now): Tab[] {
  const editable = job.can_edit && !job.closed
  const fixes = editable ? cvFixes(job).length : 0
  const last = job.tries[0]
  const tabs: Tab[] = [{ id: 'job', title: 'Job' }]
  if (job.has_cv) tabs.push({ id: 'cv', title: 'CV', mark: now.unsaved.cv ? 'not saved' : fixes ? `${fixes} to fix` : undefined })
  if (hasLetter(job)) tabs.push({ id: 'letter', title: 'Cover letter', mark: now.unsaved.letter ? 'not saved' : editable && coverHasGap(job) ? 'gap to fill' : undefined })
  if (now.check || FILLING.includes(job.status) || now.stage === 'apply' || last?.answers.length || last?.has_screenshot)
    tabs.push({ id: 'form', title: 'Form', mark: now.check && !now.sending ? 'check and send' : undefined })
  return tabs
}

export type Next =
  | { do: 'open'; tab: TabId; text: string } // it is in one of the tabs
  | { do: 'write' | 'fill'; text: string; hint?: string } // starts a run
  | { do: 'again'; text: string } // back to before the form
  | { do: 'wait'; text: string } // jobbot is at it

/** The one next thing for an application on its way out, or null when there is none. */
export function nextOf(job: JobDetail, now: Now): Next | null {
  if (now.sending) return { do: 'wait', text: 'Sending…' }
  if (now.check) return { do: 'open', tab: 'form', text: 'Check and send' }
  if (isInterrupted(job)) return { do: 'again', text: 'Start again' }
  if (FILLING.includes(job.status) || now.stage === 'apply') return { do: 'wait', text: 'Filling in the form…' }
  if (job.status === 'scored' && now.stage === 'draft') return { do: 'wait', text: 'Making the CV…' }
  if (job.status !== 'ready' || job.closed) return null
  if (now.stage === 'cover') return { do: 'wait', text: 'Writing the letter…' }
  if (now.unsaved.cv) return { do: 'open', tab: 'cv', text: 'Finish the CV' }
  if (now.unsaved.letter) return { do: 'open', tab: 'letter', text: 'Finish the letter' }
  if (cvFixes(job).length) return { do: 'open', tab: 'cv', text: 'Fix the CV' }
  if (!hasLetter(job)) return { do: 'write', text: 'Write the cover letter' }
  if (coverHasGap(job)) return { do: 'open', tab: 'letter', text: 'Fill the gap in the letter' }
  if (now.sendsItself) return { do: 'fill', text: 'Fill in and send', hint: 'Sent without asking you' }
  return { do: 'fill', text: 'Fill in the form', hint: 'You check it before it is sent' }
}
