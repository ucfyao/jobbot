import { STATUSES, type Status } from './api/types'

export function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function formatTime(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export const label = (status: Status) => status.replace('_', ' ')

// What each status asks of the person, for the pills at the top.
export const NEEDS_YOU: Status[] = ['drafted', 'ready', 'needs_manual', 'blocked']

export const STATUS_ORDER: Status[] = STATUSES
