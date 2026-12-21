import type { Overview, Status } from '@/api/types'

export type Segment = 'review' | 'ready' | 'needs' | 'sent' | 'all'

export interface SegmentInfo {
  id: Segment
  title: string
  statuses: Status[] // what the segment lists; All lists every status (the Status filter narrows it)
  empty: string // shown when the segment has nothing and no filter is set
}

export const SEGMENTS: SegmentInfo[] = [
  { id: 'review', title: 'To review', statuses: ['drafted'], empty: 'Nothing to review. Tailored CVs show up here after a run.' },
  { id: 'ready', title: 'Ready', statuses: ['ready'], empty: 'Nothing approved yet. Mark a draft Ready and it waits here to be sent.' },
  { id: 'needs', title: 'Needs you', statuses: ['needs_manual', 'blocked'], empty: 'Nothing needs you. Forms jobbot could not finish show up here.' },
  {
    id: 'sent',
    title: 'Sent',
    statuses: ['submitted', 'replied', 'interview', 'offer', 'rejected', 'ghosted'],
    empty: 'Nothing sent yet.',
  },
  { id: 'all', title: 'All', statuses: [], empty: 'No applications yet. Run discover, or add a job by hand.' },
]

/** A segment id as stored in the browser, or To review when it is unknown. */
export function segmentOf(id: unknown): Segment {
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
