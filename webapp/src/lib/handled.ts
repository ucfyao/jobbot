import type { JobSummary, Status } from '@/api/types'
import { statusText } from '@/lib/format'
import { segmentInfo, segments } from '@/lib/segments'

/** An application dealt with here that belongs to another list now. Its row stays, to see what became of it, until the list is left. */
export interface Handled {
  job: JobSummary
  at: number // its place in the list
  said: string // where it is now
  undo?: () => void
}

/** The list with the handled ones where they were. One that is back in it is an ordinary row again. */
export function withHandled(items: JobSummary[], handled: Handled[]): JobSummary[] {
  const rows = [...items]
  const gone = handled.filter((h) => !items.some((job) => job.application_id === h.job.application_id))
  for (const h of gone.sort((a, b) => a.at - b.at)) rows.splice(h.at, 0, h.job)
  return rows
}

/** The list an application with this status is in, in words. */
export function whereIs(status: Status): string {
  if (status === 'skipped') return statusText(status)
  return segments().find((s) => s.statuses.includes(status))?.title ?? segmentInfo('all').title
}
