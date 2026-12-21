import { useEffect, useRef } from 'react'
import type { Overview } from '@/api/types'
import { countOf, SEGMENTS, type Segment } from '@/lib/segments'
import { cn } from '@/lib/utils'

interface Props {
  value: Segment
  onChange: (segment: Segment) => void
  overview: Overview | null
  mailPending: number // emails to confirm, shown on Sent
}

/** One of To review, Ready, Needs you (things to act on), Sent (follow-up) or All. On a phone the row scrolls sideways. */
export function SegmentTabs({ value, onChange, overview, mailPending }: Props) {
  const current = useRef<HTMLButtonElement>(null)
  // Again when the counts arrive: they make the row wider.
  const loaded = overview !== null
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) // not returned: newer browsers give a promise, which React would call
  }, [value, loaded, mailPending])
  return (
    <div
      role="group"
      aria-label="Applications"
      className="flex h-8 w-fit max-w-full shrink-0 items-stretch gap-0.5 overflow-x-auto rounded-lg bg-muted p-0.5 [scrollbar-width:none] pointer-coarse:h-11"
    >
      {SEGMENTS.map((s) => {
        const n = countOf(overview, s.id)
        const on = value === s.id
        return (
          <button
            key={s.id}
            ref={on ? current : undefined}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(s.id)}
            className={cn(
              'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-3 text-sm max-sm:gap-1 max-sm:px-1.5 whitespace-nowrap text-foreground/75 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
              on && 'bg-background font-medium text-foreground shadow-sm dark:bg-foreground/15',
            )}
          >
            {s.title}
            {n !== null && (
              <span
                className={cn(
                  'text-xs tabular-nums',
                  n === 0 && 'font-normal text-foreground/60',
                  s.id === 'needs' && n > 0 && 'font-medium text-amber-700 dark:text-amber-300',
                )}
              >
                {n}
              </span>
            )}
            {s.id === 'sent' && mailPending > 0 && (
              <span className="rounded-full bg-amber-500/15 px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                {mailPending} email{mailPending === 1 ? '' : 's'}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
