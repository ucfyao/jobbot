import { ChevronDownIcon, ChevronUpIcon, TerminalIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { answer, getRun, getRuns } from '@/api/client'
import type { Decision, RunDetail, RunOutcome, RunSummary, TaskState } from '@/api/types'
import { DecisionCard } from '@/components/run/decision-card'
import { clock, duration, EventLine, StageStrip } from '@/components/run/run-events'
import { Button } from '@/components/ui/button'
import { errorText, formatDate } from '@/lib/format'
import { PAGE_X } from '@/lib/layout'
import { titleOf } from '@/lib/steps'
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
  check: Decision | null // a filled form that waits to be sent: it is checked in its application
  onCheck: () => void
  onChange: () => void
  onError: (message: string) => void
  refreshKey: number // changes when the page refreshes, so runs made elsewhere (CLI, schedule) show up
}

/** Docked under the page: the latest run in one line, or its log and the history of runs. */
export function RunConsole({ task, open, onOpenChange, onOpenJob, check, onCheck, onChange, onError, refreshKey }: Props) {
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [selected, setSelected] = useState<number | null>(null)
  const [detail, setDetail] = useState<RunDetail | null>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const [follow, setFollow] = useState(true)
  const [more, setMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const wasOpen = useRef(open)
  const live = task?.running ? task.run_id : null
  const finished = task?.finished_at ?? ''

  // The history: on opening, whenever a task starts or ends, and when the page refreshes. Not on closing.
  useEffect(() => {
    const closing = wasOpen.current && !open
    wasOpen.current = open
    if (closing) return
    getRuns()
      .then((page) => {
        setRuns(page)
        setMore(page.length === 50)
      })
      .catch((e) => onError(errorText(e)))
  }, [open, live, finished, refreshKey]) // eslint-disable-line react-hooks/exhaustive-deps

  function loadMore() {
    const last = runs.at(-1)
    if (!last) return
    setLoadingMore(true)
    getRuns(last.id)
      .then((page) => {
        setRuns((r) => [...r, ...page])
        setMore(page.length === 50)
      })
      .catch((e) => onError(errorText(e)))
      .finally(() => setLoadingMore(false))
  }

  // A new dashboard run takes the selection; otherwise the newest run is shown.
  useEffect(() => {
    if (live !== null) setSelected(live)
  }, [live])
  const shown = selected ?? runs[0]?.id ?? null
  // A CLI or scheduled run still going: its log is read again whenever the page refreshes.
  const storedRunning = runs.find((r) => r.id === shown)?.outcome === 'running'

  useEffect(() => {
    if (!open || shown === null || shown === live) {
      setDetail(null)
      return
    }
    let stale = false
    getRun(shown)
      .then((d) => {
        if (!stale) setDetail(d)
      })
      .catch((e) => {
        if (!stale) onError(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [open, shown, live, finished, storedRunning ? refreshKey : 0]) // eslint-disable-line react-hooks/exhaustive-deps

  const isLive = shown !== null && shown === live
  const stored = detail?.id === shown ? detail : null
  // A run that just finished is shown from the task until its stored log (all events) has loaded.
  const fromTask = isLive || (stored === null && shown !== null && shown === task?.run_id)
  const events = fromTask ? (task?.events ?? []) : (stored?.events ?? [])
  const stages = fromTask ? (task?.stages ?? []) : (stored?.stages ?? [])

  useEffect(() => {
    const el = logRef.current
    if (el && follow) el.scrollTop = el.scrollHeight
  }, [events.length, follow])

  const latest = runs[0]
  const decisions = (task?.decisions ?? []).filter((d) => d.id !== check?.id)

  return (
    <section aria-label="Run log" className="shrink-0 border-t bg-zinc-950 text-zinc-300">
      <button
        type="button"
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-controls="run-console-panel"
        className={cn('flex w-full items-center gap-3 py-2 text-left text-xs hover:bg-zinc-900', PAGE_X)}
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
        <div id="run-console-panel" className="grid h-[40vh] min-h-48 grid-cols-1 grid-rows-[minmax(0,1fr)] border-t border-zinc-800 px-[max(0rem,calc(50%-60rem))] md:grid-cols-[15rem_1fr]">
          <ol className="hidden overflow-y-auto border-r border-zinc-800 text-xs md:block">
            {runs.map((run) => (
              <li key={run.id}>
                <button
                  type="button"
                  onClick={() => setSelected(run.id)}
                  aria-current={run.id === shown ? 'true' : undefined}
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
            {more && (
              <li>
                <button
                  type="button"
                  disabled={loadingMore}
                  className="w-full px-3 py-2 text-left text-zinc-500 hover:text-zinc-200 disabled:opacity-50"
                  onClick={loadMore}
                >
                  Older runs…
                </button>
              </li>
            )}
          </ol>
          <div className="flex min-h-0 flex-col">
            {task?.running && check && (
              <div className="flex shrink-0 items-center gap-3 border-b border-zinc-800 bg-background px-4 py-2 text-sm text-foreground">
                The form is filled in and waits for you.
                <Button size="sm" className="ml-auto" onClick={onCheck}>
                  Check and send
                </Button>
              </div>
            )}
            {task?.running && decisions.length > 0 && (
              <div className="max-h-full shrink-0 space-y-2 overflow-y-auto border-b border-zinc-800 bg-background p-3 text-foreground">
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
                  ⟳ {titleOf(task.current.stage)} {task.current.label}: {task.current.text}…
                </div>
              )}
              {fromTask ? task?.error && <div className="text-red-400">✗ {task.error}</div> : stored?.error && <div className="text-red-400">✗ {stored.error}</div>}
              {events.length === 0 && !(isLive && task?.current) && <div className="text-zinc-600">Nothing logged.</div>}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
