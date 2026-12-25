import { ArrowLeftIcon, ChevronRightIcon, OctagonAlertIcon, PlayIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { getSchedule, startRun } from '@/api/client'
import type { MissingItem, Overview, SetupId, SetupItem } from '@/api/types'
import { DailyRun } from '@/components/run/daily-run'
import { FindPane } from '@/components/run/find-pane'
import { TICK } from '@/components/run/run-fields'
import { RunStars } from '@/components/run/run-stars'
import { FileText, TextToggle } from '@/components/settings/as-text'
import { Help, TOUCH } from '@/components/settings/form-kit'
import { ApplyPane, DraftPane, ScorePane, TrackPane } from '@/components/run/step-panes'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useConfig } from '@/hooks/useConfig'
import { useRefreshable } from '@/hooks/useRefreshable'
import { brokenFile } from '@/lib/config-files'
import { confirmed } from '@/lib/confirm'
import { errorText } from '@/lib/format'
import { callNotes, programName, resetText, stoppedFor, stuck } from '@/lib/models'
import { show as goTo } from '@/lib/show'
import { type RunChoice, STEPS, type StepId, titleOf, waiting } from '@/lib/steps'
import { leave } from '@/lib/unsaved'
import { cn } from '@/lib/utils'

const ABOUT = 'Tick steps to run them, and click one to set it up. Settings are saved for every run, the daily run included.'
const NOTHING = { count: 0, text: '' }

export type RunPane = StepId | 'daily'

const DAILY = { id: 'daily', title: 'Daily run' } as const

// Where in settings.yaml the settings of a pane are. The daily run is not in a file.
const SECTION: Record<Exclude<RunPane, 'daily'>, string> = { find_jobs: 'search', score_jobs: 'gate', tailor_cvs: 'draft', auto_apply: 'submit', check_replies: 'track' }

/** Whether Apply sends by itself: the one setting to see without opening its step. */
const howItSends = (autoSubmit: boolean, dryRun: boolean) => (dryRun ? 'Dry run' : autoSubmit ? 'Sends by itself' : 'Asks first')

// What a run needs that is filled in here: the step it belongs to, in a few words, and its field.
export const TO_ADD: Record<string, { pane: StepId; text: string; field: string } | undefined> = {
  country: { pane: 'find_jobs', text: 'Choose a country', field: 'run-country' },
  searches: { pane: 'find_jobs', text: 'Add a job title', field: 'run-searches' },
  preferences: { pane: 'score_jobs', text: 'Add job preferences', field: 'run-wants' },
}

// What a run needs that is filled in on the Settings page. The details are next to each other there: several count as one thing to do.
const DETAILS: Record<string, string | undefined> = { name: 'Add your name', email: 'Add your email', phone: 'Add your phone' }

/** What is left to do before a run, one entry for each place to go; `item` is what it leads to. */
function toDo(blocking: MissingItem[]): { text: string; about: string; item: MissingItem }[] {
  const details = blocking.filter((item) => DETAILS[item.key])
  return blocking
    .filter((item) => !details.includes(item) || item === details[0])
    .map((item) => {
      if (item === details[0] && details.length > 1) return { text: 'Add your details', about: details.map((d) => d.label).join(', '), item }
      return { text: TO_ADD[item.key]?.text ?? DETAILS[item.key] ?? item.label, about: item.why, item }
    })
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
  onModels: () => void // to the models and their calls a day, in Settings
  onFixConfig: () => void // to the file that does not load, in Settings
  setup: SetupItem[]
  onSetup: (id: SetupId) => void // to where it is set up, outside this dialog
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
  onModels,
  onFixConfig,
  setup,
  onSetup,
  onStarted,
  onError,
}: Props) {
  const config = useConfig(open, onConfigSaved)
  const schedule = useRefreshable(getSchedule, [open])
  const [inPane, setInPane] = useState(false) // on a narrow screen: the settings, not the list of steps
  const [starting, setStarting] = useState(false)
  const [asText, setAsText] = useState(false) // the pane shown as the text of settings.yaml
  const [flash, setFlash] = useState(false) // the boxes to tick, after Run with none ticked
  const boxes = useRef<HTMLOListElement>(null)
  const settings = config.view?.settings ?? null
  const ticked = STEPS.filter((step) => choice.steps.includes(step.id))
  const stages = ticked.flatMap((step) => step.stages)
  const blocking = missing.filter((item) => stages.some((stage) => stageNeeds[stage]?.includes(item.key)))
  const noCv = missing.find((item) => item.key === 'masters')
  const companies = Object.values(config.view?.employers ?? {}).some((list) => list.length > 0)
  const nowhere = settings !== null && choice.steps.includes('find_jobs') && settings.search.sites.length === 0 && !companies
  const notes = pane !== 'daily' && settings ? callNotes(pane, settings, overview) : []
  const paneTitle = pane === 'daily' ? DAILY.title : titleOf(pane)

  /** The first thing a step still needs. */
  const toAdd = (id: RunPane) => missing.map((item) => TO_ADD[item.key]).find((add) => add?.pane === id)

  /** The same, only for a step that is ticked: the others do not have to be ready. */
  const needed = (id: RunPane) => (ticked.some((step) => step.id === id) ? toAdd(id) : undefined)

  /** What stands beside a name on the left: only what matters without opening it, first why it would do nothing. */
  function note(id: RunPane): React.ReactNode {
    if (id === 'daily') return schedule.data?.installed ? (schedule.data.at ?? 'On') : 'Off'
    if (!settings) return null
    if (id === 'check_replies' && setup.some((item) => item.id === 'gmail' && !item.done)) return 'Connect Gmail'
    const why = stuck(id, settings, overview)
    if (why) return <span className="text-amber-700 dark:text-amber-400">{why}</span>
    return id === 'auto_apply' ? howItSends(settings.submit.auto_submit, choice.dryRun) : null
  }

  /** Run with nothing ticked: shows where to tick, on a phone back in the list of steps. */
  function pointToSteps() {
    flushSync(() => {
      setInPane(false)
      setFlash(true)
    })
    boxes.current?.querySelector<HTMLElement>('[role=checkbox]')?.focus()
  }

  async function start() {
    setStarting(true)
    try {
      if (!(await config.saved())) return // the refused setting is marked in its pane
      const submit = settings?.submit
      if (submit?.auto_submit && !choice.dryRun && choice.steps.includes('auto_apply')) {
        const sends = `Up to ${submit.max_per_run} applications that score ${submit.auto_min_score} and up are sent without asking you${settings?.draft.skip_review && choice.steps.includes('tailor_cvs') ? ', CVs written in this run included' : ''}. A sent application cannot be taken back.`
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

  /** Checks for replies now, without the other ticked steps. */
  async function check() {
    setStarting(true)
    try {
      if (!(await config.saved())) return
      await startRun(['check_replies'])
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

  const toSetup = (id: SetupId) => leavePane(() => onSetup(id))

  const entry = (id: RunPane, title: string, tick?: React.ReactNode) => {
    const { count, text } = id === 'daily' ? NOTHING : waiting(id, overview)
    const auto = id === 'auto_apply' // the one step that can send something: it stands out
    const lit = auto && choice.steps.includes(id)
    const quiet = lit ? 'text-foreground/70' : pane === id ? 'text-muted-foreground md:text-foreground/70' : 'text-muted-foreground' // darker on a coloured row
    const need = needed(id)
    return (
      <li key={id} data-on={lit || undefined} className={cn(auto && 'auto-apply', 'flex items-center rounded-lg hover:bg-muted/60 has-[button[data-row]:focus-visible]:bg-muted/60', pane === id && 'md:bg-muted md:hover:bg-muted')}>
        {auto && (
          <span className="auto-apply-tints" aria-hidden="true">
            <i />
            <i />
          </span>
        )}
        {tick}
        <button type="button" data-row aria-current={pane === id ? 'true' : undefined} onClick={() => show(id, need?.field)} className="flex min-h-9 pointer-coarse:min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
          <span className="truncate text-sm">{title}</span>
          {auto && <RunStars className="-ml-0.5 size-4 shrink-0" />}
          {need && <span role="img" aria-label={need.text} title={need.text} className="size-1.5 shrink-0 rounded-full bg-amber-600 dark:bg-amber-400" />}
          <span className={cn('ml-auto shrink-0 text-xs', quiet)}>{note(id)}</span>
          {count > 0 && (
            <span title={text} className={cn('text-xs tabular-nums', quiet)}>
              {count}
            </span>
          )}
          <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground md:hidden" />
        </button>
      </li>
    )
  }

  // Before the steps: nearly all of them need a CV, and adding one fills in most of the details too.
  if (noCv)
    return (
      <Dialog key="cv" open={open} onOpenChange={onOpenChange}>
        <DialogContent className={TOUCH}>
          <DialogHeader>
            <DialogTitle>Add your CV first</DialogTitle>
            <DialogDescription>Jobs are scored against it, and every CV you send is tailored from it.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => onFill(noCv)}>Add your CV</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) return onOpenChange(true)
        leavePane(() => {
          setInPane(false)
          setFlash(false)
          onOpenChange(false)
        })
      }}
    >
      <DialogContent
        className={cn('flex h-[min(42rem,calc(100svh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[51rem]', TOUCH)}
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
          <div className="flex items-center gap-1.5">
            <DialogTitle>Choose what to run</DialogTitle>
            <Help of="running" text={ABOUT} />
          </div>
          <DialogDescription className="sr-only">{ABOUT}</DialogDescription>
          {settings &&
            stoppedFor(choice.steps, settings, overview?.stopped ?? []).map(({ program, until }) => (
              <p key={program} className="text-sm text-destructive">
                {programName(program)} limit reached, back at {resetText(until)}
              </p>
            ))}
        </div>

        <div className="grid min-h-0 flex-1 md:grid-cols-[16rem_minmax(0,1fr)]">
          <nav aria-label="Steps" className={cn('min-h-0 overflow-y-auto p-2 md:border-r', inPane && 'max-md:hidden')}>
            <ol ref={boxes} className={cn(flash && 'tick-flash')} onAnimationEnd={(e) => e.animationName.startsWith('tick-flash') && setFlash(false)}>
              {STEPS.map((step) =>
                entry(
                  step.id,
                  titleOf(step.id),
                  <Checkbox
                    className={cn('ml-2.5', TICK)}
                    aria-label={`Run ${titleOf(step.id)}`}
                    checked={choice.steps.includes(step.id)}
                    onCheckedChange={() => onChoice({ steps: STEPS.map((s) => s.id).filter((id) => (id === step.id) !== choice.steps.includes(id)) })}
                  />,
                ),
              )}
            </ol>
            <ul className="mt-2 border-t pt-2">{entry(DAILY.id, DAILY.title)}</ul>
          </nav>

          <section key={pane} aria-label={paneTitle} className={cn('min-h-0 overflow-y-auto px-5 py-4', !inPane && 'max-md:hidden')}>
            <div className="flex min-h-7 items-center gap-3">
              <Button variant="outline" size="sm" className="md:hidden" onClick={() => leavePane(() => setInPane(false))}>
                <ArrowLeftIcon /> Steps
              </Button>
              <h3 className="mr-auto font-medium">{paneTitle}</h3>
              {pane !== 'daily' && settings && (
                <TextToggle of={paneTitle} on={asText} onClick={() => (asText ? leavePane() : openText())} />
              )}
            </div>
            {asText && <p className="text-sm text-muted-foreground">settings.yaml</p>}
            <div className="mb-2" />
            {pane === 'daily' ? (
              <DailyRun schedule={schedule.data} onChange={schedule.refresh} {...{ config, missing, stageNeeds }} />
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
                {notes.length > 0 && (
                  <div className="mb-2 flex items-center gap-3 text-sm">
                    <div className="min-w-0 flex-1 text-amber-700 dark:text-amber-400">
                      {notes.map((text) => (
                        <p key={text}>{text}</p>
                      ))}
                    </div>
                    <Button variant="outline" aria-label="Change models and limits" onClick={() => leavePane(onModels)}>
                      Change
                    </Button>
                  </div>
                )}
                {pane === 'find_jobs' && <FindPane {...{ config, settings }} />}
                {pane === 'score_jobs' && <ScorePane {...{ config, settings }} />}
                {pane === 'tailor_cvs' && <DraftPane {...{ config, settings }} />}
                {pane === 'auto_apply' && <ApplyPane {...{ config, settings, choice, onChoice, setup }} onSetup={toSetup} />}
                {pane === 'check_replies' && <TrackPane {...{ config, settings, setup }} onSetup={toSetup} onCheck={busy || starting || configErrors.length > 0 ? undefined : () => leavePane(() => void check())} />}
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
        <div className="flex items-center gap-x-4 gap-y-2 border-t px-5 py-3 max-sm:flex-col max-sm:items-stretch sm:justify-end">
          <div role="status" className={cn('min-w-0 text-sm text-muted-foreground', nowhere && 'text-destructive')}>
            {nowhere ? (
              'Find jobs needs a site or a company to search.'
            ) : busy ? (
              'Something is running: wait for it, or stop it.'
            ) : configErrors.length > 0 ? (
              'Fix the config to run.'
            ) : asText ? (
              'Save or close the text to run.'
            ) : ticked.length === 0 ? (
              <span className="text-foreground">Tick a step to run.</span>
            ) : blocking.length > 0 ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-amber-700 dark:text-amber-400">To run:</span>
                {toDo(blocking).map(({ text, about, item }) => {
                  const add = TO_ADD[item.key]
                  return (
                    <Button key={item.key} variant="link" title={about} className="h-auto p-0 underline" onClick={() => (add ? show(add.pane, add.field) : leavePane(() => onFill(item)))}>
                      {text}
                    </Button>
                  )
                })}
              </div>
            ) : null}
          </div>
          <Button disabled={busy || starting || nowhere || asText || configErrors.length > 0 || blocking.length > 0} onClick={ticked.length === 0 ? pointToSteps : () => leavePane(() => void start())}>
            <PlayIcon /> Run{ticked.length > 0 && ` ${ticked.length} step${ticked.length === 1 ? '' : 's'}`}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
