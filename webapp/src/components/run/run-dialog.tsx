import { ArrowLeftIcon, ChevronRightIcon, OctagonAlertIcon, PlayIcon } from 'lucide-react'
import { useState } from 'react'
import { getSchedule, startRun } from '@/api/client'
import type { Overview } from '@/api/types'
import { DailyRun } from '@/components/run/daily-run'
import { FindPane, SITES } from '@/components/run/find-pane'
import { ApplyPane, ApprovePane, CoverPane, DraftPane, ModelsPane, ScorePane, TrackPane } from '@/components/run/step-panes'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { useRunConfig } from '@/hooks/useRunConfig'
import { errorText } from '@/lib/format'
import { type RunChoice, STEPS, type StepId, waitingText } from '@/lib/steps'
import { cn } from '@/lib/utils'

export type RunPane = StepId | 'daily' | 'models'

const EVERY_RUN: { id: 'daily' | 'models'; title: string; about: string }[] = [
  { id: 'daily', title: 'Daily run', about: 'Runs the steps you pick here on its own every day. It never applies.' },
  { id: 'models', title: 'Models', about: 'What a step uses unless it says otherwise.' },
]

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  pane: RunPane
  onPane: (pane: RunPane) => void
  choice: RunChoice
  onChoice: (change: Partial<RunChoice>) => void
  overview: Overview | null
  busy: boolean
  configErrors: string[]
  onFixConfig: () => void
  onReview: () => void // the CVs that wait, in To review
  onStarted: () => void
  onError: (message: string) => void
}

/** Everything about running: which steps, what each one does, and when. */
export function RunDialog({ open, onOpenChange, pane, onPane, choice, onChoice, overview, busy, configErrors, onFixConfig, onReview, onStarted, onError }: Props) {
  const config = useRunConfig(open)
  const schedule = useRefreshable(getSchedule, [open])
  const [inPane, setInPane] = useState(false) // on a narrow screen: the settings, not the list of steps
  const [starting, setStarting] = useState(false)

  const settings = config.view?.settings ?? null
  const ticked = STEPS.filter((step) => choice.steps.includes(step.id))
  const searches = settings?.search.queries ?? []
  const searching = searches.filter((q) => q.enabled).length
  const sites = SITES.filter((site) => settings?.platforms[site.id]).length
  const nowhere = settings !== null && choice.steps.includes('find') && (searching === 0 || !Object.values(settings.platforms).some(Boolean))
  const current = STEPS.find((step) => step.id === pane) ?? EVERY_RUN.find((entry) => entry.id === pane) ?? STEPS[0]

  const under = (id: RunPane) => {
    if (id === 'find') return settings ? `${searching} of ${searches.length} searches · ${sites} of ${SITES.length} sites` : ''
    if (id === 'track') return 'Gmail and follow-ups'
    if (id === 'daily') return schedule.data?.installed ? `Every day at ${schedule.data.at}` : 'Off'
    if (id === 'models') return settings ? `${settings.providers.default === 'codex' ? 'Codex' : 'Claude'}, time limit` : ''
    return waitingText(id, overview)
  }

  async function start() {
    setStarting(true)
    try {
      if (!(await config.saved())) return // the refused setting is marked in its pane
      await startRun(ticked.flatMap((step) => step.stages), { dryRun: choice.dryRun })
      onOpenChange(false)
      onStarted()
    } catch (e) {
      onError(errorText(e))
    } finally {
      setStarting(false)
    }
  }

  function show(id: RunPane) {
    onPane(id)
    setInPane(true)
  }

  const entry = (id: RunPane, title: string, tick?: React.ReactNode) => (
    <li key={id} className={cn('flex items-center rounded-lg hover:bg-muted/50', pane === id && 'md:bg-muted md:hover:bg-muted')}>
      {tick}
      <button type="button" aria-current={pane === id ? 'true' : undefined} onClick={() => show(id)} className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          <span className="block truncate text-xs text-muted-foreground">{under(id)}</span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </button>
    </li>
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setInPane(false)
        onOpenChange(next)
      }}
    >
      <DialogContent
        className="flex h-[min(46rem,calc(100svh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
        onOpenAutoFocus={(e) => {
          e.preventDefault() // the dialog itself, not its first small link
          ;(e.currentTarget as HTMLElement).focus()
        }}
        onEscapeKeyDown={(e) => {
          // In a field with an Esc of its own, Esc leaves the field, not the dialog.
          if (document.activeElement?.closest('[data-escape="own"]')) e.preventDefault()
        }}
      >
        <div className="space-y-1.5 border-b px-5 py-4 pr-12">
          <DialogTitle>Run</DialogTitle>
          <DialogDescription>Tick what this run should do. Settings are saved as you change them, for every run.</DialogDescription>
          {overview?.limit_hit && <p className="text-sm text-destructive">The subscription limit was reached today: steps that use a model stop early.</p>}
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[17rem_minmax(0,1fr)]">
          <nav aria-label="Steps" className={cn('min-h-0 overflow-y-auto p-2 md:border-r', inPane && 'max-md:hidden')}>
            <div className="flex items-center gap-3 px-2.5 py-1.5 text-xs text-muted-foreground">
              <span className="mr-auto">Steps, in order</span>
              <button type="button" className="cursor-pointer underline underline-offset-4 hover:text-foreground" onClick={() => onChoice({ steps: STEPS.map((s) => s.id) })}>
                All
              </button>
              <button type="button" className="cursor-pointer underline underline-offset-4 hover:text-foreground" onClick={() => onChoice({ steps: [] })}>
                None
              </button>
            </div>
            <ol>
              {STEPS.map((step) =>
                entry(
                  step.id,
                  step.title,
                  <Checkbox
                    className="ml-2.5"
                    aria-label={`Run ${step.title}`}
                    checked={choice.steps.includes(step.id)}
                    onCheckedChange={() => {
                      onChoice({ steps: STEPS.map((s) => s.id).filter((id) => (id === step.id) !== choice.steps.includes(id)) })
                      onPane(step.id)
                    }}
                  />,
                ),
              )}
            </ol>
            <div className="mx-2.5 mt-2 border-t pt-3 pb-1 text-xs text-muted-foreground">For every run</div>
            <ul>{EVERY_RUN.map(({ id, title }) => entry(id, title))}</ul>
          </nav>

          <section key={pane} aria-label={current.title} className={cn('min-h-0 overflow-y-auto px-5 py-4', !inPane && 'max-md:hidden')}>
            <Button variant="outline" size="sm" className="mb-3 md:hidden" onClick={() => setInPane(false)}>
              <ArrowLeftIcon /> Steps
            </Button>
            <h3 className="font-medium">{current.title}</h3>
            <p className="mb-2 text-sm text-muted-foreground">{current.about}</p>
            {pane === 'daily' ? (
              <DailyRun schedule={schedule.data} onChange={schedule.refresh} />
            ) : config.view === null ? (
              <div className="space-y-3">
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            ) : settings === null ? (
              <p className="text-sm text-muted-foreground">These settings show once settings.yaml loads again.</p>
            ) : (
              <>
                {pane === 'find' && <FindPane {...{ config, settings, overview }} />}
                {pane === 'score' && <ScorePane {...{ config, settings, overview }} />}
                {pane === 'draft' && <DraftPane {...{ config, settings, overview }} />}
                {pane === 'approve' && <ApprovePane {...{ config, settings, overview, onReview }} ticked={choice.steps.includes('approve')} />}
                {pane === 'cover' && <CoverPane {...{ config, settings, overview }} />}
                {pane === 'apply' && <ApplyPane {...{ config, settings, overview, choice, onChoice }} />}
                {pane === 'track' && <TrackPane {...{ config, settings, overview }} />}
                {pane === 'models' && <ModelsPane {...{ config, settings }} />}
              </>
            )}
          </section>
        </div>

        {configErrors.length > 0 && (
          <Alert variant="destructive" className="rounded-none border-x-0 border-b-0">
            <OctagonAlertIcon />
            <AlertTitle>The config has errors: runs will not start until they are fixed</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4 break-words">
                {configErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
              <Button size="sm" variant="outline" className="mt-2" onClick={onFixConfig}>
                Open the files
              </Button>
            </AlertDescription>
          </Alert>
        )}
        <div className="flex items-center gap-4 border-t px-5 py-3">
          <p className={cn('min-w-0 flex-1 text-xs text-muted-foreground', nowhere && 'text-destructive')}>
            {nowhere ? 'Find jobs needs at least one search and one site.' : busy ? 'Something is running: wait for it, or stop it.' : ticked.map((step) => step.title).join(' → ') || 'Nothing ticked'}
          </p>
          <Button disabled={busy || starting || nowhere || ticked.length === 0 || configErrors.length > 0} onClick={start}>
            <PlayIcon /> Run {ticked.length} step{ticked.length === 1 ? '' : 's'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
