import type { Overview, Status } from '@/api/types'

export type Segment = 'review' | 'ready' | 'sent' | 'all'

export interface SegmentInfo {
  id: Segment
  title: string
  statuses: Status[] // what the segment lists; All lists every status (the Status filter narrows it)
  empty: string // shown when the segment has nothing and no filter is set
}

export const SEGMENTS: SegmentInfo[] = [
  { id: 'review', title: 'New', statuses: ['drafted'], empty: 'Nothing new. Jobs that fit you show up here after a run, each with a CV made for it.' },
  { id: 'ready', title: 'Applying', statuses: ['ready', 'filling', 'awaiting_submit', 'needs_manual', 'blocked'], empty: 'Nothing on the way. Press Apply on a job under New to start.' },
  {
    id: 'sent',
    title: 'Applied',
    statuses: ['submitted', 'replied', 'interview', 'offer', 'rejected', 'ghosted'],
    empty: 'Not applied to any job yet.',
  },
  { id: 'all', title: 'All', statuses: [], empty: 'No applications yet. Run discover, or add a job by hand.' },
]

/** A segment id as stored in the browser, or New when it is unknown. */
export function segmentOf(id: unknown): Segment {
  if (id === 'needs') return 'ready' // an old address: they had their own list
  return SEGMENTS.find((s) => s.id === id)?.id ?? 'review'
}

export function segmentInfo(id: Segment): SegmentInfo {
  return SEGMENTS.find((s) => s.id === id) ?? SEGMENTS[0]
}

/** How many applications a segment holds; null for All, which shows no count. */
export function countOf(overview: Overview | null, id: Segment): number | null {
  if (id === 'all' || !overview) return null
  return segmentInfo(id).statuses.reduce((n, s) => n + (overview.by_status[s] ?? 0), 0)
}

/** What the Status filter offers: every status, in as few words as the person needs. */
export const STATUS_GROUPS: { title: string; statuses: Status[] }[] = [
  { title: 'Getting ready', statuses: ['discovered', 'scored'] },
  ...SEGMENTS.filter((s) => s.id !== 'all').map(({ title, statuses }) => ({ title, statuses })),
  { title: 'Skipped', statuses: ['skipped'] },
  { title: 'Not a match', statuses: ['gated_out'] },
]

/** The groups a status filter has on. */
export const groupsOn = (statuses: Status[]) => STATUS_GROUPS.filter((g) => g.statuses.some((s) => statuses.includes(s)))
