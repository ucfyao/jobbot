import { ArrowLeftIcon, ChevronRightIcon, OctagonAlertIcon, PlayIcon } from 'lucide-react'
import { useState } from 'react'
import { getSchedule, startRun } from '@/api/client'
import type { MissingItem, Overview, SettingsValues } from '@/api/types'
import { DailyRun } from '@/components/run/daily-run'
import { FindPane } from '@/components/run/find-pane'
import { FileText, TextToggle } from '@/components/settings/as-text'
import { TOUCH } from '@/components/settings/form-kit'
import { ApplyPane, ApprovePane, CoverPane, DraftPane, ModelsPane, ScorePane, TrackPane } from '@/components/run/step-panes'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useConfig } from '@/hooks/useConfig'
import { useRefreshable } from '@/hooks/useRefreshable'
import { brokenFile } from '@/lib/config-files'
import { confirmed } from '@/lib/confirm'
import { errorText } from '@/lib/format'
import { show as goTo } from '@/lib/show'
import { type RunChoice, STEPS, type StepId, waiting } from '@/lib/steps'
import { leave } from '@/lib/unsaved'
import { cn } from '@/lib/utils'

const NOTHING = { count: 0, text: '' }

export type RunPane = StepId | 'daily' | 'models'

const EVERY_RUN: { id: 'daily' | 'models'; title: string; about?: string }[] = [
  { id: 'daily', title: 'Daily run', about: 'It never applies.' },
  { id: 'models', title: 'Models' },
]

// Where in settings.yaml the settings of a pane are. The daily run is not in a file.
const SECTION: Record<Exclude<RunPane, 'daily'>, string> = { find: 'search', score: 'gate', draft: 'draft', approve: 'submit.auto_min_score', cover: 'draft.cover_on_ready', apply: 'submit', track: 'track', models: 'providers' }

/** What a step does as it is set up now, in a few words. */
function inShort(id: StepId, { search, gate, draft, submit, track }: SettingsValues, dryRun: boolean): string {
  switch (id) {
    case 'find': {
      const searches = search.queries.filter((q) => q.enabled).length
      return [searches === 1 ? '1 search' : `${searches} searches`, search.city || search.region || search.country].filter(Boolean).join(' · ')
    }
    case 'score':
      return `${gate.match_threshold} and up`
    case 'draft':
      return `Up to ${gate.max_drafts_per_run} CVs`
    case 'approve':
      return `${submit.auto_min_score} and up`
    case 'cover':
      return draft.cover_on_ready ? 'Also when a CV is approved' : 'Only in a run'
    case 'apply':
      return dryRun ? 'Dry run, sends nothing' : submit.auto_submit ? `Sends ${submit.auto_min_score} and up by itself` : 'Asks before each send'
    case 'track':
      return `Follow up after ${track.follow_up_days} days`
  }
}

// What a run needs that is filled in here: the step it belongs to, in a few words, and its field.
export const TO_ADD: Record<string, { pane: StepId; text: string; field: string } | undefined> = {
  country: { pane: 'find', text: 'Choose a country', field: 'run-country' },
  searches: { pane: 'find', text: 'Add a search', field: 'run-searches' },
  preferences: { pane: 'score', text: 'Say what you want', field: 'run-wants' },
}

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
  onFixConfig: () => void // to the file that does not load, in Settings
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
  const config = useConfig(open, onConfigSaved)
  const schedule = useRefreshable(getSchedule, [open])
  const [inPane, setInPane] = useState(false) // on a narrow screen: the settings, not the list of steps
  const [starting, setStarting] = useState(false)
  const [asText, setAsText] = useState(false) // the pane shown as the text of settings.yaml
  const settings = config.view?.settings ?? null
  const ticked = STEPS.filter((step) => choice.steps.includes(step.id))
  const stages = ticked.flatMap((step) => step.stages)
  const blocking = missing.filter((item) => stages.some((stage) => stageNeeds[stage]?.includes(item.key)))
  const companies = Object.values(config.view?.employers ?? {}).some((list) => list.length > 0)
  const nowhere = settings !== null && choice.steps.includes('find') && settings.search.sites.length === 0 && !companies
  const current = STEPS.find((step) => step.id === pane) ?? EVERY_RUN.find((entry) => entry.id === pane) ?? STEPS[0]

  /** The first thing a step still needs. */
  const toAdd = (id: RunPane) => missing.map((item) => TO_ADD[item.key]).find((add) => add?.pane === id)

  /** What stands under a name on the left: how it is set up, or what it still needs. */
  function under(id: RunPane): string {
    if (id === 'daily') return schedule.data?.installed ? `Every day at ${schedule.data.at}` : 'Off'
    if (!settings) return ''
    if (id === 'models') return settings.providers.default === 'codex' ? 'Codex' : 'Claude'
    return toAdd(id)?.text ?? inShort(id, settings, choice.dryRun)
  }

  async function start() {
    setStarting(true)
    try {
      if (!(await config.saved())) return // the refused setting is marked in its pane
      const submit = settings?.submit
      if (submit?.auto_submit && !choice.dryRun && choice.steps.includes('apply')) {
        const sends = `Up to ${submit.max_per_run} applications that score ${submit.auto_min_score} and up are sent without asking you. A sent application cannot be taken back.`
        if (!(await confirmed({ title: 'Run and send applications?', text: sends, action: 'Run and send' }))) return
      }
      await startRun(ticked.flatMap((step) => step.stages), { dryRun: choice.dryRun })
      onOpenChange(false)
      onStarted()
    } catch (e) {
      onError(errorText(e))
    } finally {
      setStarting(false)
    }
  }

  /** Goes on with `then`, back from the text to the form; not when the person stays with unsaved edits. */
  function leavePane(then?: () => void) {
    leave(() => {
      setAsText(false)
      then?.()
    })
  }

  /** Shows the file in the place of the pane, once what was just changed in the form is in it. */
  function openText() {
    leave(() => void config.saved().then(() => setAsText(true)))
  }

  function show(id: RunPane, field?: string) {
    leavePane(() => {
      onPane(id)
      setInPane(true)
      if (field) goTo(field)
    })
  }

  const entry = (id: RunPane, title: string, tick?: React.ReactNode) => {
    const { count, text } = id === 'daily' || id === 'models' ? NOTHING : waiting(id, overview)
    return (
      <li key={id} className={cn('flex items-center rounded-lg hover:bg-muted/60 has-[button[data-row]:focus-visible]:bg-muted/60', pane === id && 'md:bg-muted md:hover:bg-muted')}>
        {tick}
        <button type="button" data-row aria-current={pane === id ? 'true' : undefined} onClick={() => show(id, toAdd(id)?.field)} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{title}</span>
            <span className={cn('block truncate text-xs text-muted-foreground', toAdd(id) && 'text-amber-700 dark:text-amber-400')}>{under(id)}</span>
          </span>
          {count > 0 && (
            <span title={text} className="text-xs text-muted-foreground tabular-nums">
              {count}
            </span>
          )}
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </li>
    )
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return onOpenChange(true)
        leavePane(() => {
          setInPane(false)
          onOpenChange(false)
        })
      }}
    >
      <DialogContent
        className={cn('flex h-[min(42rem,calc(100svh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl', TOUCH)}
        onOpenAutoFocus={(e) => {
          e.preventDefault() // the dialog itself, not its first small link
          ;(e.currentTarget as HTMLElement).focus()
        }}
        onInteractOutside={(e) => {
          if ((e.target as HTMLElement).closest('[data-sonner-toaster]')) e.preventDefault() // Undo of a save made here
        }}
        onEscapeKeyDown={(e) => {
          // In a field with an Esc of its own, Esc leaves the field, not the dialog.
          if (document.activeElement?.closest('[data-escape="own"]')) e.preventDefault()
        }}
      >
        <div className="space-y-1.5 border-b px-5 py-4 pr-12">
          <DialogTitle>Run</DialogTitle>
          <DialogDescription>Settings are saved for every run, the daily run included.</DialogDescription>
          {overview?.limit_hit && <p className="text-sm text-destructive">The subscription limit was reached today: steps that use a model stop early.</p>}
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[16rem_minmax(0,1fr)]">
          <nav aria-label="Steps" className={cn('min-h-0 overflow-y-auto p-2 md:border-r', inPane && 'max-md:hidden')}>
            <div className="flex items-center gap-3 px-2.5 py-1.5 text-xs text-muted-foreground">
              <span className="mr-auto">Tick to run, click to set up</span>
              <button type="button" className="cursor-pointer underline underline-offset-4 hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-1" onClick={() => onChoice({ steps: STEPS.map((s) => s.id) })}>
                All
              </button>
              <button type="button" className="cursor-pointer underline underline-offset-4 hover:text-foreground pointer-coarse:min-h-11 pointer-coarse:px-1" onClick={() => onChoice({ steps: [] })}>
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
                      leavePane(() => {
                        onChoice({ steps: STEPS.map((s) => s.id).filter((id) => (id === step.id) !== choice.steps.includes(id)) })
                        onPane(step.id)
                      })
                    }}
                  />,
                ),
              )}
            </ol>
            <ul className="mt-2 border-t pt-2">{EVERY_RUN.map(({ id, title }) => entry(id, title))}</ul>
          </nav>

          <section key={pane} aria-label={current.title} className={cn('min-h-0 overflow-y-auto px-5 py-4', !inPane && 'max-md:hidden')}>
            <Button variant="outline" size="sm" className="mb-3 md:hidden" onClick={() => leavePane(() => setInPane(false))}>
              <ArrowLeftIcon /> Steps
            </Button>
            <div className="flex min-h-7 items-center justify-between gap-2">
              <h3 className="font-medium">{current.title}</h3>
              {pane !== 'daily' && settings && (
                <TextToggle of={current.title} on={asText} onClick={() => (asText ? leavePane() : openText())} />
              )}
            </div>
            {asText ? <p className="text-sm text-muted-foreground">settings.yaml</p> : current.about && <p className="text-sm text-muted-foreground">{current.about}</p>}
            <div className="mb-2" />
            {pane === 'daily' ? (
              <DailyRun schedule={schedule.data} onChange={schedule.refresh} missing={missing.length} />
            ) : config.view === null ? (
              <div className="space-y-3">
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            ) : settings === null ? (
              <p className="text-sm text-muted-foreground">settings.yaml does not load: fix it in Settings.</p>
            ) : asText ? (
              <FileText
                file="settings.yaml"
                at={SECTION[pane]}
                height="min(32vh, 16rem)"
                onSaved={() => {
                  void config.reload()
                  onConfigSaved()
                }}
                onClose={() => setAsText(false)}
              />
            ) : (
              <>
                {pane === 'find' && <FindPane {...{ config, settings }} />}
                {pane === 'score' && <ScorePane {...{ config, settings }} />}
                {pane === 'draft' && <DraftPane {...{ config, settings }} />}
                {pane === 'approve' && <ApprovePane {...{ config, settings, overview, onReview }} />}
                {pane === 'cover' && <CoverPane {...{ config, settings }} />}
                {pane === 'apply' && <ApplyPane {...{ config, settings, choice, onChoice }} onScore={() => show('approve')} />}
                {pane === 'track' && <TrackPane {...{ config, settings }} />}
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
              {brokenFile(configErrors) && (
                <Button size="sm" variant="outline" className="mt-2" onClick={onFixConfig}>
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
                {blocking.map((item) => {
                  const add = TO_ADD[item.key]
                  return (
                    <li key={item.key} className="flex flex-wrap items-center gap-x-2">
                      <span className="font-medium">{item.label}</span>
                      <span className="text-xs">({item.why})</span>
                      <Button size="sm" variant="link" className="h-auto p-0" onClick={() => (add ? show(add.pane, add.field) : onFill(item))}>
                        {item.where}
                      </Button>
                    </li>
                  )
                })}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        <div className="flex items-center gap-4 border-t px-5 py-3">
          <p className={cn('min-w-0 flex-1 text-xs text-muted-foreground', nowhere && 'text-destructive')}>
            {nowhere
              ? 'Find jobs needs a site or a company to search.'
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
          <Button disabled={busy || starting || nowhere || asText || ticked.length === 0 || configErrors.length > 0 || blocking.length > 0} onClick={() => leavePane(() => void start())}>
            <PlayIcon /> Run {ticked.length} step{ticked.length === 1 ? '' : 's'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
