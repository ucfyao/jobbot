import { Fragment } from 'react'
import type { Overview } from '@/api/types'
import { countOf, SEGMENTS, type Segment } from '@/lib/segments'
import { cn } from '@/lib/utils'

interface Props {
  value: Segment
  onChange: (segment: Segment) => void
  overview: Overview | null
  mailPending: number // emails to confirm, shown on Sent
}

/** To review, Ready, Needs you (things to act on) | Sent (follow-up) | All. */
export function SegmentTabs({ value, onChange, overview, mailPending }: Props) {
  return (
    <div role="group" aria-label="Applications" className="flex flex-wrap items-center gap-1">
      {SEGMENTS.map((s) => {
        const n = countOf(overview, s.id)
        return (
          <Fragment key={s.id}>
            {(s.id === 'sent' || s.id === 'all') && <span aria-hidden className="mx-1 hidden h-5 w-px bg-border sm:block" />}
            <button
              type="button"
              aria-pressed={value === s.id}
              onClick={() => onChange(s.id)}
              className={cn(
                'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                value === s.id && 'bg-muted font-medium text-foreground',
              )}
            >
              {s.title}
              {n !== null && <span className="text-xs text-muted-foreground tabular-nums">{n}</span>}
              {s.id === 'sent' && mailPending > 0 && (
                <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                  {mailPending} email{mailPending === 1 ? '' : 's'}
                </span>
              )}
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}
