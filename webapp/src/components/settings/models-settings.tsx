import { ChevronRightIcon, RefreshCwIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { getUsage, refreshUsage } from '@/api/client'
import type { ModelCall, ProgramUsage } from '@/api/types'
import { DefaultProgram, ModelRows } from '@/components/models/model-rows'
import { BAR } from '@/components/stats/shared'
import { Skeleton } from '@/components/ui/skeleton'
import type { Config } from '@/hooks/useConfig'
import { useRefreshable } from '@/hooks/useRefreshable'
import { compact, errorText } from '@/lib/format'
import { callText, PROGRAMS, resetText } from '@/lib/models'
import { MODEL_STAGES, STEPS } from '@/lib/steps'
import { cn } from '@/lib/utils'
import { FileSection } from './as-text'
import { Row, Section } from './form-kit'
import { IconAction } from './icon-action'
import { MeasurePick, UsageDays, useMeasure } from './usage-days'

const NOTHING = <p className="text-sm text-muted-foreground">Shown after the first call.</p>

/** How long a limit counts for: which ones there are depends on the program and the plan. */
function windowText(minutes: number): string {
  if (minutes === 10080) return 'Week'
  if (minutes >= 40320 && minutes <= 44640) return 'Month'
  if (minutes % 1440 === 0) return minutes === 1440 ? 'Day' : `${minutes / 1440} days`
  return minutes % 60 === 0 ? `${minutes / 60} hours` : `${minutes} minutes`
}

function Limit({ name, minutes, used, resets }: { name: string; minutes: number; used: number | null; resets: string | null }) {
  const label = windowText(minutes)
  const full = used !== null && used >= 100
  const high = used !== null && used >= 80
  return (
    <div className="grid grid-cols-[4rem_minmax(0,1fr)_4.5rem] items-center gap-x-3 text-sm sm:grid-cols-[4rem_minmax(0,1fr)_4.5rem_8.5rem]">
      <span className="text-muted-foreground">{label}</span>
      <div role="meter" aria-label={`${name}, ${label}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(used ?? 0, 100)} aria-valuetext={used === null ? 'Unknown' : `${Math.round(used)}% used`} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className={cn('h-full rounded-full', full ? 'bg-destructive' : high ? 'bg-amber-500' : BAR)} style={{ width: `${Math.min(used ?? 0, 100)}%` }} />
      </div>
      <span className={cn('text-right tabular-nums', used === null && 'text-muted-foreground', high && 'font-medium text-amber-700 dark:text-amber-400', full && 'text-destructive dark:text-destructive')}>{used === null ? 'Unknown' : full ? 'Used up' : `${Math.round(used)}%`}</span>
      <span className="text-xs text-muted-foreground tabular-nums max-sm:col-start-2 max-sm:row-start-2">{resets && `${full ? 'back' : 'resets'} ${resetText(resets)}`}</span>
    </div>
  )
}

function Limits({ program }: { program: ProgramUsage }) {
  const name = PROGRAMS[program.id]
  const { windows, read_at, stopped_until } = program
  return (
    <div className="grid gap-x-4 gap-y-1.5 py-2 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <div className="text-sm max-sm:flex max-sm:items-baseline max-sm:gap-2">
        {name}
        {read_at && <div className="text-xs text-muted-foreground">as of {resetText(read_at)}</div>}
      </div>
      <div className="space-y-2">
        {windows.length === 0 && !stopped_until && <p className="text-sm text-muted-foreground">Unknown</p>}
        {windows.map((w) => (
          <Limit key={w.minutes} name={name} minutes={w.minutes} used={w.used_percent} resets={w.resets_at} />
        ))}
        {stopped_until && !windows.some((w) => (w.used_percent ?? 0) >= 100) && <p className="text-sm text-destructive">Limit reached, back at {resetText(stopped_until)}</p>}
      </div>
    </div>
  )
}

const stageTitle = (id: string) => MODEL_STAGES.find((stage) => stage.id === id)?.title ?? 'Read your CV'

function Call({ call }: { call: ModelCall }) {
  const tokens = [call.input_tokens !== null && `${compact(call.input_tokens)} in`, call.output_tokens !== null && `${compact(call.output_tokens)} out`].filter(Boolean).join(' · ')
  return (
    <li className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] gap-x-3 py-1.5 text-sm sm:grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_3rem]">
      <span className="text-muted-foreground tabular-nums">{resetText(call.at)}</span>
      <span>{stageTitle(call.stage)}</span>
      <span className="truncate text-muted-foreground max-sm:col-start-2 max-sm:row-start-2">{callText(call.provider, call.model)}</span>
      <span className={cn('min-w-0 break-words tabular-nums max-sm:col-start-2 max-sm:row-start-3', call.outcome === 'ok' ? 'text-muted-foreground' : 'text-destructive')}>{call.outcome === 'ok' ? tokens : call.error}</span>
      <span className="text-right text-muted-foreground tabular-nums max-sm:col-start-3 max-sm:row-start-1">{Math.round(call.seconds)}s</span>
    </li>
  )
}

/** Every model call: what is left of the subscriptions, which model each step uses, and what was used. */
export function ModelsSettings({ config, busy }: { config: Config; busy: boolean }) {
  const usage = useRefreshable(getUsage, [busy])
  const [asked, setAsked] = useState<Awaited<ReturnType<typeof getUsage>> | null>(null) // what Codex just said
  const [asking, setAsking] = useState(false)
  const [open, setOpen] = useState(false)
  const [measure, setMeasure] = useMeasure()
  const { refresh } = usage
  const data = asked ?? usage.data
  const programs = data?.programs.filter((p) => p.installed) ?? []
  const known = programs.some((p) => p.windows.length > 0 || p.stopped_until)

  useEffect(() => setAsked(null), [usage.data])

  useEffect(() => {
    if (!busy) return
    const id = setInterval(() => void refresh(), 10_000)
    return () => clearInterval(id)
  }, [busy, refresh])

  async function ask() {
    setAsking(true)
    try {
      setAsked(await refreshUsage())
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setAsking(false)
    }
  }

  return (
    <div className="space-y-5">
      <Section
        title="Usage limits"
        help="Of your whole subscription, your own use of Claude Code and Codex included. Claude's numbers come with each call; Codex can be asked."
        action={programs.some((p) => p.id === 'codex') && <IconAction label="Ask Codex" icon={<RefreshCwIcon className={cn(asking && 'animate-spin motion-reduce:animate-none')} />} disabled={asking} onClick={() => void ask()} />}
      >
        {data === null ? <Skeleton className="h-16" /> : known ? <div className="-my-2 divide-y">{programs.map((p) => <Limits key={p.id} program={p} />)}</div> : NOTHING}
      </Section>

      <FileSection id="models" title="Models" file="settings.yaml" at="providers" broken={config.view?.settings === null} onSaved={config.reload}>
        <Row title="Default program" className="mb-3 max-w-sm" errors={config.problemsAt('providers.default')}>
          <DefaultProgram config={config} usage={data} />
        </Row>
        <ModelRows steps={STEPS.map((step) => step.id)} config={config} usage={data} />
      </FileSection>

      <Section title="Last 14 days" action={data !== null && data.days.length > 0 && <MeasurePick value={measure} onChange={setMeasure} />}>
        {data === null ? <Skeleton className="h-28" /> : data.days.length > 0 ? <UsageDays days={data.days} measure={measure} /> : NOTHING}
      </Section>

      <Section title="Recent calls" action={data !== null && data.recent.length > 0 && <IconAction label={open ? 'Hide' : 'Show'} of="Recent calls" icon={<ChevronRightIcon className={cn('transition-transform', open && 'rotate-90')} />} aria-expanded={open} onClick={() => setOpen(!open)} />}>
        {data !== null && data.recent.length === 0 ? (
          NOTHING
        ) : open && data ? (
          <ul className="-my-1.5 divide-y">
            {data.recent.map((call) => (
              <Call key={call.id} call={call} />
            ))}
          </ul>
        ) : null}
      </Section>
    </div>
  )
}
