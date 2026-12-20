import { ChevronDownIcon, ChevronUpIcon, TerminalIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { answer, getRun, getRuns } from '@/api/client'
import type { RunDetail, RunOutcome, RunSummary, TaskState } from '@/api/types'
import { DecisionCard } from '@/components/run/decision-card'
import { clock, duration, EventLine, StageStrip } from '@/components/run/run-events'
import { errorText, formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'

const OUTCOME: Record<RunOutcome, [string, string]> = {
  ok: ['✓', 'text-emerald-400'],
  stopped: ['!', 'text-amber-400'],
  error: ['✗', 'text-red-400'],
  running: ['⟳', 'text-sky-400'],
  interrupted: ['?', 'text-zinc-500'],
}
const TRIGGER = { dashboard: 'dashboard', cli: 'CLI', schedule: 'scheduled' } as const

function when(run: RunSummary) {
  const day = formatDate(run.started_at)
  const today = formatDate(new Date().toISOString())
  return `${day === today ? 'today' : day} ${clock(run.started_at).slice(0, 5)}`
}

function took(run: RunSummary) {
  if (!run.finished_at) return ''
  return duration((new Date(run.finished_at).getTime() - new Date(run.started_at).getTime()) / 1000)
}

interface Props {
  task: TaskState | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpenJob: (id: number) => void
  onChange: () => void
  onError: (message: string) => void
}

/** Docked under the page: the latest run in one line, or its log and the history of runs. */
export function RunConsole({ task, open, onOpenChange, onOpenJob, onChange, onError }: Props) {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const [follow, setFollow] = useState(true)
  const live = task?.running ? task.run_id : null
  const finished = task?.finished_at ?? ''

  // The history: on opening and whenever a task starts or ends.
  useEffect(() => {
    getRuns().then(setRuns).catch((e) => onError(errorText(e)))
  }, [open, live, finished]) // eslint-disable-line react-hooks/exhaustive-deps

  // A new dashboard run takes the selection; otherwise the newest run is shown.
  useEffect(() => {
    if (live !== null) setSelected(live)
  }, [live])
  const shown = selected ?? runs[0]?.id ?? null

  useEffect(() => {
    if (!open || shown === null || shown === live) {
      setDetail(null)
      return
    }
    getRun(shown).then(setDetail).catch((e) => onError(errorText(e)))
  }, [open, shown, live, finished]) // eslint-disable-line react-hooks/exhaustive-deps

  const isLive = shown !== null && shown === task?.run_id
  const events = isLive ? (task?.events ?? []) : (detail?.events ?? [])
  const stages = isLive ? (task?.stages ?? []) : (detail?.stages ?? [])

  useEffect(() => {
    const el = logRef.current
    if (el && follow) el.scrollTop = el.scrollHeight
  }, [events.length, follow])

  const latest = runs[0]
  const decisions = task?.decisions ?? []

  return (
    <section aria-label="Run log" className="shrink-0 border-t bg-zinc-950 text-zinc-300">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-2 text-left text-xs hover:bg-zinc-900 lg:px-6"
      >
        <TerminalIcon className="size-3.5 shrink-0 text-zinc-500" />
        {task?.running ? (
          <>
            <span className="font-medium text-zinc-100">{task.label}</span>
            <StageStrip stages={task.stages} />
            {task.current && (
              <span className="min-w-0 truncate text-zinc-500">
                {task.current.label} {task.current.text}…
              </span>
            )}
          </>
        ) : latest ? (
          <span className="min-w-0 truncate">
            <span className={OUTCOME[latest.outcome][1]}>{OUTCOME[latest.outcome][0]}</span> Last run {when(latest)} ({TRIGGER[latest.trigger]}) ·{' '}
            {latest.label} · {latest.error ?? latest.summary} {took(latest) && `· ${took(latest)}`}
          </span>
        ) : (
          <span className="text-zinc-500">No runs yet. Start one with Run.</span>
        )}
        <span className="ml-auto shrink-0 text-zinc-500">{open ? <ChevronDownIcon className="size-4" /> : <ChevronUpIcon className="size-4" />}</span>
      </button>

      {open && (
        <div className="grid h-[40vh] min-h-48 grid-cols-1 border-t border-zinc-800 md:grid-cols-[15rem_1fr]">
          <ol className="hidden overflow-y-auto border-r border-zinc-800 text-xs md:block">
            {runs.map((run) => (
              <li key={run.id}>
                <button
                  type="button"
                  onClick={() => setSelected(run.id)}
                  className={cn('w-full px-3 py-2 text-left hover:bg-zinc-900', run.id === shown && 'bg-zinc-900')}
                >
                  <div className="flex gap-1.5">
                    <span className={OUTCOME[run.outcome][1]}>{OUTCOME[run.outcome][0]}</span>
                    <span className="text-zinc-200">{when(run)}</span>
                    <span className="text-zinc-500">{TRIGGER[run.trigger]}</span>
                  </div>
                  <div className="truncate pl-4 text-zinc-500">
                    {run.label} {took(run) && `· ${took(run)}`}
                  </div>
                </button>
              </li>
            ))}
            {runs.length === 50 && (
              <li>
                <button
                  type="button"
                  className="w-full px-3 py-2 text-left text-zinc-500 hover:text-zinc-200"
                  onClick={() => getRuns(runs.at(-1)!.id).then((more) => setRuns((r) => [...r, ...more]))}
                >
                  Older runs…
                </button>
              </li>
            )}
          </ol>
          <div className="flex min-h-0 flex-col">
            {isLive && decisions.length > 0 && (
              <div className="space-y-2 border-b border-zinc-800 bg-background p-3 text-foreground">
                {decisions.map((d) => (
                  <DecisionCard
                    key={d.id}
                    decision={d}
                    onAnswer={(value) =>
                      answer(d.id, value)
                        .catch((e) => onError(errorText(e)))
                        .finally(onChange)
                    }
                  />
                ))}
              </div>
            )}
            <StageStrip stages={stages} className="border-b border-zinc-800 px-4 py-2" />
            <div
              ref={logRef}
              onScroll={(e) => {
                const el = e.currentTarget
                setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 24)
              }}
              className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-4 py-2 font-mono text-xs"
            >
              {events.map((event, i) => (
                <EventLine key={`${event.at}-${i}`} event={event} stages={stages} onOpen={onOpenJob} />
              ))}
              {isLive && task?.current && (
                <div className="text-sky-400">
                  ⟳ {task.current.stage} {task.current.label}: {task.current.text}…
                </div>
              )}
              {!isLive && detail?.error && <div className="text-red-400">✗ {detail.error}</div>}
              {isLive && task?.error && <div className="text-red-400">✗ {task.error}</div>}
              {events.length === 0 && !task?.current && <div className="text-zinc-600">Nothing logged.</div>}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
