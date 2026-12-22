import type { Event, Lane, Status } from '@/api/types'
import { withoutUndone } from '@/lib/activity'
import { statusText } from '@/lib/format'

export const ROUNDS: Lane[] = ['screening', 'assessment', 'interviews', 'final']

export function ago(days: number | null): string {
  if (days === null) return '—'
  return days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`
}

export interface Step {
  title: string
  note: string | null // what happened at this step, under its title: Replied, the round, Rejected
  at: string | null // when it got there
  state: 'done' | 'now' | 'ahead'
  bad?: boolean // it ended here
}

/** The same five steps for every application, from a match to an offer. */
const WAY: Status[] = ['drafted', 'ready', 'submitted', 'interview', 'offer']
// The step each status stands at; one that ended (rejected, skipped) stands where it was when it ended.
const STEP: Partial<Record<Status, number>> = { discovered: -1, scored: -1, gated_out: 0, drafted: 0, ready: 1, submitted: 2, replied: 2, ghosted: 2, interview: 3, offer: 4 }
const ENDED: Status[] = ['gated_out', 'skipped', 'rejected', 'ghosted']

/** Where an application is on the way, what it went through, and what may come. `round` names the interview it is in. */
export function stepsOf(status: Status, events: Event[], { round, confirmed = true }: { round?: string; confirmed?: boolean } = {}): Step[] {
  const kept = withoutUndone(events)
  const at = (to: Status) => kept.findLast((e) => e.to_status === to)?.created_at ?? null
  const from = kept.findLast((e) => e.to_status === status)?.from_status
  const here = STEP[status] ?? Math.max(0, (from && STEP[from]) ?? (status === 'rejected' ? 2 : 0))
  const bad = ENDED.includes(status)
  const note = bad || status === 'replied' ? statusText(status) : status === 'interview' ? (round ?? null) : status === 'submitted' && !confirmed ? 'No confirmation' : null
  return WAY.map((id, i): Step => {
    const title = statusText(id)
    if (i === here) return { title, note, at: at(status) ?? at(id), state: 'now', bad }
    return i < here ? { title, note: null, at: at(id), state: 'done' } : { title, note: null, at: null, state: 'ahead' }
  })
}
