import type { Event, Lane, Status } from '@/api/types'
import { withoutUndone } from '@/lib/activity'

export const ROUNDS: Lane[] = ['screening', 'assessment', 'interviews', 'final']

export function ago(days: number | null): string {
  if (days === null) return '—'
  return days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`
}

export interface Step {
  title: string
  at: string | null // when it got there
  state: 'done' | 'now' | 'ahead'
  bad?: boolean // it ended here
}

const WAY: [Status, string][] = [
  ['submitted', 'Applied'],
  ['replied', 'Replied'],
  ['interview', 'Interview'],
  ['offer', 'Offer'],
]
const ENDS: Partial<Record<Status, string>> = { rejected: 'Rejected', ghosted: 'No reply' }

/** The way of a sent application: what it reached, where it is, and what may come. `round` names the interview it is in. */
export function stepsOf(status: Status, events: Event[], round: string): Step[] {
  const kept = withoutUndone(events)
  const at = (to: Status) => kept.findLast((e) => e.to_status === to)?.created_at ?? null
  const here = WAY.findIndex(([id]) => id === status)
  const end = ENDS[status]
  const steps = WAY.flatMap(([id, title], i): Step[] => {
    if (id === status) return [{ title: id === 'interview' ? round : title, at: at(id), state: 'now' }]
    if (id === 'submitted' || ((end || i < here) && at(id))) return [{ title, at: at(id), state: 'done' }]
    return !end && i > here ? [{ title, at: null, state: 'ahead' }] : [] // one it went past is left out
  })
  return end ? [...steps, { title: end, at: at(status), state: 'now', bad: true }] : steps
}
