import type { Sort, Status } from '@/api/types'
import type { Segment } from '@/lib/segments'

export interface Filters {
  status: Status[]
  platform: string[]
  minScore: number | null
  search: string
  sort: Sort
  page: number
  pageSize: number
}

/** How many values of the Filter menu are on. Only All has a Status filter: the other segments are a set of statuses. */
export function activeCount(filters: Filters, segment: Segment): number {
  return (segment === 'all' ? filters.status.length : 0) + filters.platform.length + (filters.minScore === null ? 0 : 1)
}
