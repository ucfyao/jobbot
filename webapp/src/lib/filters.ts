import type { Sort, Status } from '@/api/types'
import { groupsOn, type Segment } from '@/lib/segments'

export interface Filters {
  status: Status[]
  platform: string[]
  minScore: number | null
  search: string
  sort: Sort
  sentSort: Sort // of Applied, where how far they have come matters more
  page: number
  pageSize: number
}

/** Which of the two orders a segment keeps. */
export const sortKey = (segment: Segment) => (segment === 'sent' ? 'sentSort' : 'sort')

/** How many values of the Filter menu are on. Only All has a Status filter: the other segments are a set of statuses. */
export function activeCount(filters: Filters, segment: Segment): number {
  return (segment === 'all' ? groupsOn(filters.status).length : 0) + filters.platform.length + (filters.minScore === null ? 0 : 1)
}
