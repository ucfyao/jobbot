import type { Event, JobDetail } from '@/api/types'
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

/** One go at the form: `path` is every move after "filling", up to where it left the application. */
function formLine(path: Event[]): Line {
  const end = path.at(-1)
  const filled = path.some((e) => e.to_status === 'awaiting_submit')
  if (!end || end.to_status === 'awaiting_submit') return { kind: 'form', text: filled ? 'The form is filled and waits for you' : 'Filling the form' }
  const detail = ['dry_run', 'declined'].includes(end.note) ? '' : end.note
  switch (end.to_status) {
    case 'submitted':
      return { kind: 'sent', text: 'Application sent', detail }
    case 'blocked':
      return { kind: 'problem', text: 'Could not get through the form', detail }
    case 'needs_manual':
      return { kind: 'problem', text: filled ? 'Sent, but no confirmation seen' : 'jobbot could not finish the form', detail }
    case 'skipped':
      return { kind: 'out', text: 'Skipped while filling the form', detail }
    default:
      if (filled || !detail) return { kind: 'form', text: 'Filled the form, not sent', detail }
      if (/^later\b/.test(detail)) return { kind: 'form', text: 'You left the form for later' }
      return { kind: 'problem', text: `The form was not filled: ${shortError(detail)}`, detail: shortError(detail) === detail ? '' : detail }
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
  switch (to) {
    case 'discovered':
      return { kind: 'found', text: note ? sentence(note).replace(/ on (\w)/, (_, first: string) => ` on ${first.toUpperCase()}`) : 'Found' }
    case 'scored':
      return from === 'discovered' ? { kind: 'scored', text: sentence(note.replace(/^score /, 'scored ')) || 'Scored' } : { kind: 'moved', text: you ? 'You chose to apply anyway' : 'Brought back', detail }
    case 'gated_out':
      return { kind: 'out', text: 'Not a match', detail }
    case 'drafted':
      return from === 'ready' && !note ? { kind: 'moved', text: 'You sent it back to review' } : draftLine(note)
    case 'ready':
      return { kind: 'ready', text: you ? 'You chose to apply' : 'Approved to send', detail }
    case 'submitted':
      return { kind: 'sent', text: you ? 'You applied' : 'Application sent', detail }
    case 'replied':
      return { kind: 'news', text: 'They replied', detail }
    case 'interview':
      return { kind: 'good', text: 'Interview', detail }
    case 'offer':
      return { kind: 'good', text: 'Offer', detail }
    case 'rejected':
      return { kind: 'out', text: 'Rejected', detail }
    case 'ghosted':
      return { kind: 'out', text: note ? sentence(note) : 'No reply' }
    case 'skipped':
      return { kind: 'out', text: you ? 'You skipped it' : 'Skipped', detail }
    default:
      return { kind: 'moved', text: statusText(to), detail }
  }
}

/** "node: approved", or "redrafted from node: approved; asked: shorter" */
function draftLine(note: string): Line {
  const drafted = /^(redrafted from )?([^:]+): (\w+)(?:; asked: ([\s\S]+))?$/.exec(note)
  if (!drafted) return { kind: 'written', text: 'CV drafted', detail: note }
  const [, again, master, result, asked] = drafted
  const text = `CV ${again ? 'drafted again' : 'drafted'} from “${master}”${result === 'approved' ? '' : ', the checks did not pass it'}`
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
    if (first.to_status === 'filling') {
      const path: Event[] = []
      while (events[i + 1] && ['filling', 'awaiting_submit'].includes(events[i].to_status)) path.push(events[++i])
      // Skipped at the form: it is put back to ready first, in the same step.
      const after = events[i + 1]
      if (path.at(-1)?.to_status === 'ready' && after?.to_status === 'skipped' && after.actor === 'system') path.push(events[++i])
      said = formLine(path)
    } else if (first.to_status === 'scored' && next?.to_status === 'gated_out') {
      i++
      said = { kind: 'out', text: `${line(first).text}, not a match`, detail: next.note }
    } else if (first.note === 'taken over by you' && next?.to_status === 'submitted') {
      continue // the next line says it
    } else {
      said = line(first)
    }
    lines.push({ key: `event-${first.id}`, at: events[i].created_at, ...said })
  }
  return lines.reverse()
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
