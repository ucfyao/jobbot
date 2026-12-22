import { type Overview, type Status, STATUSES } from '@/api/types'
import { statusText } from '@/lib/format'
import { STATES } from '@/lib/states'

export type Segment = 'review' | 'ready' | 'sent' | 'all'

export interface SegmentInfo {
  id: Segment
  title: string
  statuses: Status[] // what the segment lists; All lists every status (the Status filter narrows it)
  empty: string // shown when the segment has nothing and no filter is set
}

const EMPTY: Record<Segment, string> = {
  review: 'No matches yet. Jobs that fit you show up here after a run, each with a CV made for it.',
  ready: 'Nothing on the way. Press Apply on a job under Matched to start.',
  sent: 'Not applied to any job yet.',
  all: 'No applications yet. Run discover, or add a job by hand.',
}
const LIST: Record<Exclude<Segment, 'all'>, keyof typeof STATES.lists> = { review: 'new', ready: 'applying', sent: 'applied' }

/** The lists, from the server's (STATES): each is called by the word of its first status. Read them through
 * these functions, as the server's lists arrive after this module loads. */
export function segments(): SegmentInfo[] {
  const lists = (Object.keys(LIST) as (keyof typeof LIST)[]).map((id) => {
    const statuses = STATES.lists[LIST[id]]
    return { id, title: statuses[0] ? statusText(statuses[0]) : id, statuses, empty: EMPTY[id] }
  })
  return [...lists, { id: 'all', title: 'All', statuses: [], empty: EMPTY.all }]
}

/** A segment id as stored in the browser, or Matched when it is unknown. */
export function segmentOf(id: unknown): Segment {
  if (id === 'needs') return 'ready' // an old address: they had their own list
  return segments().find((s) => s.id === id)?.id ?? 'review'
}

export function segmentInfo(id: Segment): SegmentInfo {
  return segments().find((s) => s.id === id) ?? segments()[0]
}

/** How many applications a segment holds; null for All, which shows no count. */
export function countOf(overview: Overview | null, id: Segment): number | null {
  if (id === 'all' || !overview) return null
  return segmentInfo(id).statuses.reduce((n, s) => n + (overview.by_status[s] ?? 0), 0)
}

/** What the Status filter offers: every status, in as few words as the person needs. The lists first, then
 * every other word, with what comes before them (Getting ready) at the top. */
export function statusGroups(): { title: string; statuses: Status[] }[] {
  const lists = segments().filter((s) => s.id !== 'all')
  const listed = new Set(lists.flatMap((s) => s.statuses))
  const others = new Map<string, Status[]>()
  for (const status of STATUSES.filter((s) => !listed.has(s))) others.set(statusText(status), [...(others.get(statusText(status)) ?? []), status])
  const rest = [...others].map(([title, statuses]) => ({ title, statuses }))
  const first = rest.filter((g) => g.statuses.includes('discovered'))
  return [...first, ...lists.map(({ title, statuses }) => ({ title, statuses })), ...rest.filter((g) => !first.includes(g))]
}

/** The groups a status filter has on. */
export const groupsOn = (statuses: Status[]) => statusGroups().filter((g) => g.statuses.some((s) => statuses.includes(s)))
