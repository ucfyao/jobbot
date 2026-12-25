import type { EventResult, RunEvent, StageProgress } from '@/api/types'
import { titleOf } from '@/lib/steps'
import { cn } from '@/lib/utils'

export const MARK: Record<EventResult, string> = { ok: '✓', skip: '–', warn: '!', error: '✗', busy: '⟳', info: '·' }
export const TONE: Record<EventResult, string> = {
  ok: 'text-emerald-400',
  skip: 'text-zinc-500',
  warn: 'text-amber-400',
  error: 'text-red-400',
  busy: 'text-sky-400',
  info: 'text-zinc-500',
}

const STOPPED = 'stopped' // the summary of a stage you stopped (pipeline/runner.py)

export const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })

export function duration(seconds: number) {
  const s = Math.round(seconds)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`
}

/** ✓ Find jobs 14 · ⟳ Score jobs 6/14 · ✗ Read postings — one entry per stage the run has reached. */
export function StageStrip({ stages, className }: { stages: StageProgress[]; className?: string }) {
  if (stages.length === 0) return null
  return (
    <ol className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs', className)}>
      {stages.map((s) => {
        const result: EventResult = s.state === 'running' ? 'busy' : s.state === 'failed' ? 'error' : s.errors.length || s.summary === STOPPED ? 'warn' : 'ok'
        const count = s.state === 'running' ? (s.total !== null ? `${s.done}/${s.total}` : `${s.done}`) : s.total !== null ? `${s.done}` : ''
        return (
          <li key={s.stage} className="flex items-center gap-1" title={s.summary || undefined}>
            <span className={cn(TONE[result], result === 'busy' && 'animate-spin [animation-duration:2s]')}>{MARK[result]}</span>
            <span className="text-zinc-200">{titleOf(s.stage)}</span>
            {count && <span className="text-zinc-500 tabular-nums">{count}</span>}
          </li>
        )
      })}
    </ol>
  )
}

/** One line of a run's log. A line about an application opens it; a stage's end is followed by that stage's errors. */
export function EventLine({ event, stages, onOpen }: { event: RunEvent; stages: StageProgress[]; onOpen: (id: number) => void }) {
  if (event.kind === 'start') return null // the stage totals show in the strip
  const text = event.kind === 'end' && event.text !== STOPPED ? `done: ${event.text}` : event.text
  const errors = event.kind === 'end' ? (stages.find((s) => s.stage === event.stage)?.errors ?? []) : []
  return (
    <>
      <div className="flex gap-2 whitespace-pre-wrap">
        <span className="shrink-0 text-zinc-600 tabular-nums">{clock(event.at)}</span>
        <span className={cn('w-3 shrink-0 text-center', TONE[event.result])}>{MARK[event.result]}</span>
        <span className="w-36 shrink-0 text-zinc-500">{titleOf(event.stage)}</span>
        <span className="min-w-0 text-zinc-300">
          {event.label &&
            (event.application_id !== null ? (
              // A span, not a <button>: a button is laid out as one box, so a long label could not wrap like text.
              <span
                role="button"
                tabIndex={0}
                className="cursor-pointer underline decoration-zinc-600 decoration-dotted underline-offset-2 hover:text-white focus-visible:outline focus-visible:outline-zinc-400"
                onClick={() => onOpen(event.application_id!)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onOpen(event.application_id!)
                  }
                }}
              >
                {event.label}
              </span>
            ) : (
              <span className="text-zinc-200">{event.label}</span>
            ))}
          {event.label ? `: ${text}` : text}
        </span>
      </div>
      {errors.map((error, i) => (
        <div key={i} className="flex gap-2 whitespace-pre-wrap">
          <span className="invisible shrink-0 tabular-nums" aria-hidden>
            {clock(event.at)}
          </span>
          <span className="w-3 shrink-0" />
          <span className="w-16 shrink-0" />
          <span className="min-w-0 text-red-400">! {error}</span>
        </div>
      ))}
    </>
  )
}
