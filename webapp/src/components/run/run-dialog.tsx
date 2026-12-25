import { ArrowLeftIcon, ChevronRightIcon, OctagonAlertIcon, PlayIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getSchedule, startRun } from '@/api/client'
import type { FormFile, MissingItem, Overview } from '@/api/types'
import { DailyRun } from '@/components/run/daily-run'
import { FindPane } from '@/components/run/find-pane'
import { FileText, TextToggle } from '@/components/settings/as-text'
import { ApplyPane, ApprovePane, CoverPane, DraftPane, ModelsPane, ScorePane, TrackPane } from '@/components/run/step-panes'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { useRunConfig } from '@/hooks/useRunConfig'
import { brokenFile } from '@/lib/config-files'
import { errorText } from '@/lib/format'
import { type RunChoice, STEPS, type StepId, waiting } from '@/lib/steps'
import { mayLeave } from '@/lib/unsaved'
import { cn } from '@/lib/utils'

export type RunPane = StepId | 'daily' | 'models'

const EVERY_RUN: { id: 'daily' | 'models'; title: string; about?: string }[] = [
  { id: 'daily', title: 'Daily run', about: 'It never applies.' },
  { id: 'models', title: 'Models' },
]

// Where in settings.yaml the settings of a pane are. The daily run is not in a file.
const SECTION: Record<Exclude<RunPane, 'daily'>, string> = { find: 'search', score: 'gate', draft: 'draft', approve: 'gate.approve_min_score', cover: 'draft.cover_on_ready', apply: 'submit', track: 'track', models: 'providers' }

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
  missing: MissingItem[] // facts not filled in yet (setup)
  stageNeeds: Record<string, string[]> // step -> the facts it needs
  onFill: (item: MissingItem) => void // go where it is filled in
  onConfigSaved: () => void // a setting saved here may fill one in
  onFixConfig: () => void
  onReview: () => void // the CVs that wait, in Matched
  onStarted: () => void
  onError: (message: string) => void
}

/** Everything about running: which steps, what each one does, and when. */
export function RunDialog({
  open,
  onOpenChange,
  pane,
  onPane,
  choice,
  onChoice,
  overview,
  busy,
  configErrors,
  missing,
  stageNeeds,
  onFill,
  onConfigSaved,
  onFixConfig,
  onReview,
  onStarted,
  onError,
}: Props) {
  const config = useRunConfig(open, onConfigSaved)
  const schedule = useRefreshable(getSchedule, [open])
  const [inPane, setInPane] = useState(false) // on a narrow screen: the settings, not the list of steps
  const [starting, setStarting] = useState(false)
  const [asText, setAsText] = useState<{ file: FormFile; at: string } | null>(null) // the pane shown as the text of its file
  const toFix = brokenFile(configErrors)
  const fixHere = toFix?.page === 'run'
  useEffect(() => {
    if (open && fixHere) setInPane(true) // on a narrow screen too, the file to fix is what shows
  }, [open, fixHere])

  const settings = config.view?.settings ?? null
  const ticked = STEPS.filter((step) => choice.steps.includes(step.id))
  const stages = ticked.flatMap((step) => step.stages)
  const blocking = missing.filter((item) => stages.some((stage) => stageNeeds[stage]?.includes(item.key)))
  // A file that does not load has no form: its text stands in for the pane.
  const view = config.view
  const broken: FormFile | null =
    view === null || pane === 'daily' ? null : !view.settings ? 'settings.yaml' : pane !== 'find' ? null : !view.employers ? 'employers.yaml' : !view.sites ? 'sites.yaml' : null
  const text = broken ? { file: broken, at: '' } : asText
  const searches = settings?.search.queries ?? []
  const searching = searches.filter((q) => q.enabled).length
  const nowhere = settings !== null && choice.steps.includes('find') && (searching === 0 || !Object.values(settings.platforms).some(Boolean))
  const current = STEPS.find((step) => step.id === pane) ?? EVERY_RUN.find((entry) => entry.id === pane) ?? STEPS[0]

  /** What stands beside a name on the left. */
  const beside = (id: RunPane) => {
    if (id === 'daily') return schedule.data?.installed ? schedule.data.at : 'Off'
    if (id === 'models') return settings && (settings.providers.default === 'codex' ? 'Codex' : 'Claude')
    const { count, text } = waiting(id, overview)
    return count > 0 && <span title={text}>{count}</span>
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

  /** Back from the text to the form; false when the person stays with unsaved edits. */
  function leaveText(): boolean {
    if (!mayLeave()) return false
    setAsText(null)
    return true
  }

  /** Shows a file in the place of the pane, once what was just changed in the form is in it. */
  async function openText(file: FormFile, at: string) {
    await config.saved()
    setAsText({ file, at })
  }

  function show(id: RunPane) {
    if (!leaveText()) return
    onPane(id)
    setInPane(true)
  }

  const entry = (id: RunPane, title: string, tick?: React.ReactNode) => (
    <li key={id} className={cn('flex items-center rounded-lg hover:bg-muted/50', pane === id && 'md:bg-muted md:hover:bg-muted')}>
      {tick}
      <button type="button" aria-current={pane === id ? 'true' : undefined} onClick={() => show(id)} className="flex min-h-11 min-w-0 md:min-h-9 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{beside(id)}</span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground md:hidden" />
      </button>
    </li>
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !leaveText()) return
        if (!next) setInPane(false)
        onOpenChange(next)
      }}
    >
      <DialogContent
        className="flex h-[min(38rem,calc(100svh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl"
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
          <DialogDescription className="sr-only">Tick what this run should do. Settings are saved as you change them, for every run.</DialogDescription>
          {overview?.limit_hit && <p className="text-sm text-destructive">The subscription limit was reached today: steps that use a model stop early.</p>}
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[14rem_minmax(0,1fr)]">
          <nav aria-label="Steps" className={cn('min-h-0 overflow-y-auto p-2 md:border-r', inPane && 'max-md:hidden')}>
            <div className="flex items-center gap-3 px-2.5 py-1.5 text-xs text-muted-foreground">
              <span className="mr-auto">Steps</span>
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
                      if (!leaveText()) return
                      onChoice({ steps: STEPS.map((s) => s.id).filter((id) => (id === step.id) !== choice.steps.includes(id)) })
                      onPane(step.id)
                    }}
                  />,
                ),
              )}
            </ol>
            <ul className="mt-2 border-t pt-2">{EVERY_RUN.map(({ id, title }) => entry(id, title))}</ul>
          </nav>

          <section key={pane} aria-label={current.title} className={cn('min-h-0 overflow-y-auto px-5 py-4', !inPane && 'max-md:hidden')}>
            <Button variant="outline" size="sm" className="mb-3 md:hidden" onClick={() => leaveText() && setInPane(false)}>
              <ArrowLeftIcon /> Steps
            </Button>
            <div className="flex min-h-7 items-center justify-between gap-2">
              <h3 className="font-medium">{current.title}</h3>
              {pane !== 'daily' && settings && !broken && (
                <TextToggle of={current.title} on={asText !== null} onClick={() => (asText ? leaveText() : void openText('settings.yaml', SECTION[pane]))} />
              )}
            </div>
            {text ? <p className="text-sm text-muted-foreground">{text.file}</p> : current.about && <p className="text-sm text-muted-foreground">{current.about}</p>}
            <div className="mb-2" />
            {pane === 'daily' ? (
              <DailyRun schedule={schedule.data} onChange={schedule.refresh} missing={missing.length} />
            ) : config.view === null ? (
              <div className="space-y-3">
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            ) : text || settings === null ? (
              text && (
                <FileText
                  {...text}
                  height="min(32vh, 16rem)"
                  onSaved={() => {
                    void config.reload()
                    onConfigSaved()
                  }}
                  onClose={broken ? undefined : () => setAsText(null)}
                />
              )
            ) : (
              <>
                {pane === 'find' && <FindPane {...{ config, settings, overview }} onText={(file, at) => void openText(file, at)} />}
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

        {/* The one error of the file open above is said there. */}
        {configErrors.length > 0 && !(broken && configErrors.length === 1) && (
          <Alert variant="destructive" className="rounded-none border-x-0 border-b-0">
            <OctagonAlertIcon />
            <AlertTitle>The config has errors: runs will not start until they are fixed</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4 break-words">
                {configErrors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
              {toFix && !(fixHere && broken) && (
                <Button size="sm" variant="outline" className="mt-2" onClick={() => (fixHere ? show('find') : onFixConfig())}>
                  Fix it
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
        {configErrors.length === 0 && blocking.length > 0 && (
          <Alert className="rounded-none border-x-0 border-b-0 border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
            <OctagonAlertIcon />
            <AlertTitle>Fill these in first: the steps you ticked use them</AlertTitle>
            <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
              <ul className="space-y-1">
                {blocking.map((item) => (
                  <li key={item.key} className="flex flex-wrap items-center gap-x-2">
                    <span className="font-medium">{item.label}</span>
                    <span className="text-xs">({item.why})</span>
                    <Button size="sm" variant="link" className="h-auto p-0" onClick={() => onFill(item)}>
                      {item.where}
                    </Button>
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <div className="flex items-center gap-4 border-t px-5 py-3">
          <p className={cn('min-w-0 flex-1 text-xs text-muted-foreground', nowhere && 'text-destructive')}>
            {nowhere
              ? 'Find jobs needs at least one search and one site.'
              : busy
                ? 'Something is running: wait for it, or stop it.'
                : configErrors.length > 0
                  ? 'Fix the config to run.'
                  : asText
                    ? 'Save or close the text to run.'
                    : blocking.length > 0
                      ? `${blocking.length} to fill in first.`
                      : ''}
          </p>
          <Button disabled={busy || starting || nowhere || text !== null || ticked.length === 0 || configErrors.length > 0 || blocking.length > 0} onClick={start}>
            <PlayIcon /> Run {ticked.length} step{ticked.length === 1 ? '' : 's'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
