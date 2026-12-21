import { useEffect, useState } from 'react'
import { duration } from '@/components/run/run-events'
import { type LiveRow, liveText } from '@/lib/live'
import { cn } from '@/lib/utils'

const FLASH_MS = 2500 // as long as the animation in index.css

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return <span className="tabular-nums">{duration(Math.max(0, now - new Date(since).getTime()) / 1000)}</span>
}

/** While a run goes: what it is doing with this application, or what it just did. */
export function LiveText({ row }: { row: LiveRow }) {
  const tone = row.busy ? 'text-sky-600 dark:text-sky-400' : row.event.result === 'error' ? 'text-destructive' : 'text-emerald-700 dark:text-emerald-400'
  return (
    <span className={cn('ml-auto shrink-0 text-xs', tone)}>
      {liveText(row)} {row.busy && <Elapsed since={row.event.at} />}
    </span>
  )
}

/** After the run: a dot on what it changed, until the application is opened. */
export function UnseenDot() {
  return <span role="img" aria-label="Changed in the last run" title="Changed in the last run" className="size-2 shrink-0 rounded-full bg-sky-500" />
}

/** Lights the row up once when the run finishes with it. Goes inside a `relative` row. */
export function Flash({ row }: { row: LiveRow }) {
  if (row.busy || Date.now() - new Date(row.event.at).getTime() > FLASH_MS) return null
  return <span key={row.event.at} aria-hidden className="live-flash pointer-events-none absolute inset-0 bg-emerald-500/25" />
}
