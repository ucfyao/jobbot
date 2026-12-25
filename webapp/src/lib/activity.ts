import type { ApplyTry, Event, JobDetail } from '@/api/types'
import { plain } from '@/lib/flags'
import { sentence, statusText } from '@/lib/format'

export type ActivityKind = 'found' | 'scored' | 'out' | 'written' | 'ready' | 'form' | 'problem' | 'sent' | 'news' | 'good' | 'moved'

export interface Activity {
  key: string
  at: string
  kind: ActivityKind
  text: string
  detail?: string // the reason, the whole error, or what the form agent said
}

/** What stopped a run, in words: an error can carry a whole JSON answer. */
export function shortError(text: string): string {
  const cli = /^(\w+) exited \d+/.exec(text)
  if (cli) return `${sentence(cli[1])} stopped with an error`
  const said = text.split(/[{\n]/)[0].replace(/[\s:]+$/, '')
  return said.length > 100 ? `${said.slice(0, 100).replace(/\s+\S*$/, '')}…` : said || 'an error'
}

/** Without what was taken back: an undo and the move it undoes say nothing together. */
export function withoutUndone(events: Event[]): Event[] {
  const kept: Event[] = []
  for (const event of events) {
    const last = kept.at(-1)
    const undoes = /\bundone\b/.test(event.note) && last && last.from_status === event.to_status && last.to_status === event.from_status
    // Sent by hand is two moves, taken back in one.
    const both = /\bundone\b/.test(event.note) && last?.to_status === event.from_status && kept.at(-2)?.note === 'taken over by you' && kept.at(-2)?.from_status === event.to_status
    if (both) kept.splice(-2)
    else if (undoes) kept.pop()
    else kept.push(event)
  }
  return kept
}

type Line = Pick<Activity, 'kind' | 'text' | 'detail'>

const SENDING = 'Send pressed: waiting for its confirmation' // pipeline/apply.py

/** One go at the form, from the record of tries: a try is not a change of status. A send is the status
 * change itself, so its line comes from the history. */
function tryLine(item: ApplyTry): Line | null {
  const detail = ['dry_run', 'declined'].includes(item.notes) ? '' : item.notes
  switch (item.result) {
    case 'dry_run':
    case 'declined':
      return { kind: 'form', text: item.result === 'declined' ? 'Filled the form, you chose not to send it' : 'Filled the form, not sent', detail }
    case 'blocked':
      return { kind: 'problem', text: 'jobbot could not fill in the form', detail: plain(item.notes) }
    case 'failed':
      return { kind: 'problem', text: `The form was not filled: ${shortError(detail)}`, detail: shortError(detail) === detail ? '' : detail }
    case 'unconfirmed':
      return { kind: 'problem', text: 'Sent, but no confirmation seen', detail }
    default:
      return null // submitted, skipped: the history says it
  }
}

function line(event: Event): Line {
  const { note, from_status: from, to_status: to } = event
  const you = event.actor === 'human'
  const detail = note
  if (from === to) {
    if (note.startsWith('redrafted from ')) return draftLine(note)
    if (note.endsWith(' edited by you')) return { kind: 'written', text: `You edited the ${note.replace(/ edited by you$/, '')}` }
    return { kind: from === 'interview' ? 'good' : 'moved', text: from === 'interview' ? `Interview: ${note}` : sentence(note) }
  }
  if (to === 'submitted' && note === SENDING) return { kind: 'sent', text: 'Application sent' }
  if (from === 'submitted' && to === 'ready' && !you) return { kind: 'problem', text: 'The form did not send: nothing went', detail: note.replace(/^nothing was sent:? ?/, '') }
  switch (to) {
    case 'discovered':
      return { kind: 'found', text: note ? sentence(note).replace(/ on (\w)/, (_, first: string) => ` on ${first.toUpperCase()}`) : 'Found' }
    case 'scored':
      return from === 'discovered' ? { kind: 'scored', text: sentence(note.replace(/^score /, 'scored ')) || 'Scored' } : { kind: 'moved', text: you ? 'You chose to apply anyway' : 'Brought back', detail }
    case 'gated_out':
      return { kind: 'out', text: statusText(to), detail }
    case 'drafted':
      return from === 'ready' && !note ? { kind: 'moved', text: 'You sent it back to review' } : draftLine(note)
    case 'ready':
      if (from === 'submitted') return { kind: 'moved', text: 'You said it was not sent' }
      return { kind: 'ready', text: you ? 'You chose to apply' : 'Approved to send', detail }
    case 'submitted':
      return { kind: 'sent', text: you ? 'You applied' : 'Application sent', detail }
    case 'replied':
      return { kind: 'news', text: 'They replied', detail }
    case 'interview':
    case 'offer':
      return { kind: 'good', text: statusText(to), detail }
    case 'rejected':
      return { kind: 'out', text: statusText(to), detail }
    case 'ghosted':
      return { kind: 'out', text: note ? sentence(note) : statusText(to) }
    case 'skipped':
      return { kind: 'out', text: you ? 'You skipped it' : statusText(to), detail }
    default:
      return { kind: 'moved', text: statusText(to), detail }
  }
}

/** "node: approved", or "redrafted from node: approved; asked: shorter" */
function draftLine(note: string): Line {
  const drafted = /^(redrafted from )?([^:]+): (\w+)(?:; asked: ([\s\S]+))?$/.exec(note)
  if (!drafted) return { kind: 'written', text: 'CV tailored', detail: note }
  const [, again, master, result, asked] = drafted
  const text = `CV ${again ? 'tailored again' : 'tailored'} from “${master}”${result === 'approved' ? '' : ', the checks did not pass it'}`
  return { kind: 'written', text, detail: asked && `You asked: ${asked}` }
}

/** The history, newest first: one line for each thing that happened, not for each change of status. */
export function activity(job: JobDetail): Activity[] {
  const events = withoutUndone(job.events)
  const lines: Activity[] = []
  for (let i = 0; i < events.length; i++) {
    const first = events[i]
    const next = events[i + 1]
    let said: Line
    if (first.to_status === 'scored' && next?.to_status === 'gated_out') {
      i++
      said = { kind: 'out', text: `${line(first).text}, not a match`, detail: next.note }
    } else if (first.note === 'taken over by you' && next?.to_status === 'submitted') {
      continue // the next line says it
    } else {
      said = line(first)
    }
    lines.push({ key: `event-${first.id}`, at: events[i].created_at, ...said })
  }
  for (const item of job.tries) {
    const said = item.created_at && tryLine(item)
    if (said) lines.push({ key: `try-${item.id}`, at: item.created_at!, ...said })
  }
  return lines.sort((a, b) => a.at.localeCompare(b.at)).reverse()
}

/** Today, Yesterday, or the date; with the year when it is not this one. */
export function dayTitle(at: string, now = new Date()): string {
  const day = new Date(at)
  const before = new Date(now)
  before.setDate(now.getDate() - 1)
  if (day.toDateString() === now.toDateString()) return 'Today'
  if (day.toDateString() === before.toDateString()) return 'Yesterday'
  return day.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: day.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
}
