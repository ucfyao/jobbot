import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, CircleHelpIcon, ExternalLinkIcon, Loader2Icon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useEffect, useRef } from 'react'
import type { Answer, InterviewBoard, JobDetail as Job } from '@/api/types'
import { History } from '@/components/activity'
import { ApplyTry, Fold, FormShot } from '@/components/apply-tries'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { CoverSection } from '@/components/cover-section'
import { CvSection } from '@/components/cv-section'
import { NextStep, type NextStepActions, Standing } from '@/components/next-step'
import { Posting } from '@/components/posting'
import { SendBar, SendCheck } from '@/components/send-check'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useWide } from '@/hooks/useWide'
import { useHasDraft } from '@/lib/drafts'
import { addedSkills, checksFailed, LETTER_GAP, mustFix, remarks } from '@/lib/flags'
import { formatDate, label, sentence } from '@/lib/format'
import { segmentInfo } from '@/lib/segments'
import { cn } from '@/lib/utils'
import { FILLING, isInterrupted, nextOf, type Now, STUCK, type TabId, tabsOf } from '@/lib/workbench'

const DOUBT = /^(caution|suspicious|likely-fake|ghost)[^:]*: */i // how the scoring starts a line on a posting it doubts

const SPLIT = 80 // rem: room for the job and what is sent side by side, beside the list

interface Props {
  job: Job | null
  stale: boolean // the next application is loading: this is still the one before it
  showStatus: boolean // the list mixes statuses, so the tab above it does not say this one's
  wide: boolean // beside the list; else it takes the whole screen, with its buttons at the bottom
  now: Omit<Now, 'unsaved'>
  tab: TabId // the one asked for: stays while stepping through applications
  onTab: (tab: TabId) => void
  typing: boolean // the tab was opened by hand, so an editor in it may take the keyboard
  board: InterviewBoard | null // the stage of a sent application, and where it may go
  onPrev: (() => void) | null
  onNext: (() => void) | null
  onBack: () => void // narrow screens: back to the list
  actions: NextStepActions
  onAnswer: (value: Answer) => void // send the filled form, or not
  onDescription: (text: string) => Promise<void>
  onAddNote: (text: string) => Promise<boolean>
  onEditNote: (noteId: number, text: string) => Promise<boolean>
  onDeleteNote: (noteId: number) => void
  onSaveCv: (text: string) => Promise<boolean>
  onSaveCover: (text: string) => Promise<boolean>
  onRedraft: (master: string, requests: string) => Promise<boolean>
  busy: boolean
}

/** The right side of Applications: the open one. */
export function JobDetail({ job, stale, onPrev, onNext, onBack, ...rest }: Props) {
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col transition-opacity', stale && 'opacity-60')}>
      <div className="flex items-center gap-1 border-b px-2 py-1 lg:hidden">
        <Button variant="ghost" className="mr-auto h-11" onClick={onBack}>
          <ArrowLeftIcon /> Applications
        </Button>
        <Button variant="ghost" size="icon" className="size-11" disabled={!onPrev} onClick={() => onPrev?.()} aria-label="Previous application">
          <ChevronUpIcon />
        </Button>
        <Button variant="ghost" size="icon" className="size-11" disabled={!onNext} onClick={() => onNext?.()} aria-label="Next application">
          <ChevronDownIcon />
        </Button>
      </div>

      {job ? (
        <Open key={job.application_id} job={job} {...rest} />
      ) : (
        <div className="flex flex-1 items-center justify-center p-10 text-center text-sm text-muted-foreground">The application you pick shows here.</div>
      )}
    </div>
  )
}

/** What the job is and what to do next stay in view; the tabs below show the job or what goes to the company. */
function Open({ job, showStatus, wide, now: known, tab: wanted, onTab, typing, board, actions, onAnswer, busy, ...on }: Omit<Props, 'job' | 'stale' | 'onPrev' | 'onNext' | 'onBack'> & { job: Job }) {
  const now: Now = { ...known, unsaved: { cv: useHasDraft(job.application_id, 'cv') && job.can_edit, letter: useHasDraft(job.application_id, 'letter') && job.can_edit } }
  const next = nextOf(job, now)
  const all = tabsOf(job, now)
  const split = useWide(SPLIT) && all.length > 1 // the job stays on the left, so only what is sent needs tabs
  const tabs = split ? all.slice(1) : all
  const tab = tabs.some((t) => t.id === wanted) ? wanted : split ? firstOf(job, tabs, next) : 'job'
  const steps = <NextStep {...{ job, board, next, tab: typing ? tab : 'job', onTab, busy, ...actions }} />
  const handled = isInterrupted(job) || STUCK.includes(job.status) || job.status === 'gated_out' || segmentInfo('sent').statuses.includes(job.status) // the buttons answer what the strip says
  const facts = [
    job.location,
    job.salary ?? 'pay not stated',
    ...(job.brief?.facts ?? []),
    sentence(job.platform),
    job.ats !== 'unknown' && job.ats !== 'other' && job.ats !== job.platform ? label(job.ats) : null,
    job.posted_at && `posted ${formatDate(job.posted_at)}`,
    `found ${formatDate(job.discovered_at)}`,
  ]

  return (
    <>
      <header className="flex shrink-0 items-start gap-6 px-4 pt-4 pb-3 lg:px-6">
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-foreground/70">{job.company}</div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-xl leading-snug font-semibold max-lg:text-lg">{job.title}</h2>
            {showStatus && <StatusBadge status={job.status} />}
            {job.closed && <span className="text-xs text-destructive">posting closed</span>}
            {job.ghost_risk && job.ghost_risk !== 'low' && <span className="text-xs text-amber-700 dark:text-amber-300">may not be a real opening</span>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            <span>{facts.filter(Boolean).join(' · ')}</span>
            <a
              href={job.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-sm font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:py-2"
            >
              Posting <ExternalLinkIcon className="size-3.5" />
            </a>
          </div>
        </div>
        {wide && !handled && <div className="shrink-0 pt-1">{steps}</div>}
      </header>
      <Standing job={job} board={board}>
        {wide && handled && steps}
      </Standing>

      <div className={cn('flex min-h-0 flex-1 flex-col', split && 'grid grid-cols-[2fr_3fr] grid-rows-[minmax(0,1fr)]', (split || tabs.length === 1) && 'border-t')}>
        {split && <JobPane job={job} {...on} />}
        <div className={cn('flex min-h-0 min-w-0 flex-1 flex-col', split && 'border-l')}>
          {tabs.length > 1 && <TabBar tabs={tabs} value={tab} onChange={onTab} />}
          <div
            id="application-panel"
            role={tabs.length > 1 ? 'tabpanel' : 'region'}
            aria-label={tabs.find((t) => t.id === tab)?.title}
            className="@container flex min-h-0 flex-1 flex-col"
          >
            {tab === 'job' ? <JobPane job={job} {...on} /> : <WorkPane key={`${tab}-${typing}`} job={job} tab={tab} now={now} typing={typing} busy={busy} {...on} />}
          </div>
          {tab === 'form' && now.check && <SendBar company={job.company} sending={now.sending} onAnswer={onAnswer} />}
        </div>
      </div>

      {!wide && !(tab === 'form' && now.check) && <div className="shrink-0 border-t bg-background px-4 py-3 has-[>[role=group]:empty]:hidden">{steps}</div>}
    </>
  )
}

/** What shows beside the job until a tab is picked: what is to be done next, else what was made last. */
function firstOf(job: Job, tabs: ReturnType<typeof tabsOf>, next: ReturnType<typeof nextOf>): TabId {
  const id = next?.do === 'open' ? next.tab : job.status === 'drafted' ? 'cv' : 'letter'
  return (tabs.find((t) => t.id === id) ?? tabs[0]).id
}

function TabBar({ tabs, value, onChange }: { tabs: ReturnType<typeof tabsOf>; value: TabId; onChange: (tab: TabId) => void }) {
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [value])
  return (
    <div role="tablist" aria-label="Parts of the application" className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 [scrollbar-width:none] lg:px-4">
      {tabs.map((tab) => {
        const on = tab.id === value
        return (
          <button
            key={tab.id}
            ref={on ? current : undefined}
            type="button"
            role="tab"
            aria-selected={on}
            aria-controls="application-panel"
            onClick={() => onChange(tab.id)}
            className={cn(
              'relative inline-flex h-10 shrink-0 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-foreground/75 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset pointer-coarse:h-11',
              on && 'font-medium text-foreground after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:bg-foreground',
            )}
          >
            {tab.title}
            {tab.mark && <span className="rounded-full bg-amber-500/15 px-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">{tab.mark}</span>}
          </button>
        )
      })}
    </div>
  )
}

type Handlers = Pick<Props, 'onDescription' | 'onAddNote' | 'onEditNote' | 'onDeleteNote' | 'onSaveCv' | 'onSaveCover' | 'onRedraft'>

function JobPane({ job, onDescription, onAddNote, onEditNote, onDeleteNote }: Handlers & { job: Job }) {
  return (
    <div data-scroll className="@container min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
      <div className="grid gap-x-10 gap-y-6 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:grid-rows-[auto_1fr] @6xl:grid-cols-[minmax(0,48rem)_minmax(20rem,1fr)] @6xl:gap-x-16">
        <div className="max-w-3xl space-y-6">
          {job.brief && (
            <section className="space-y-1.5">
              <h3 className="text-sm font-semibold">What it is</h3>
              <p className="leading-relaxed">{job.brief.what}</p>
            </section>
          )}
          <Fit job={job} />
        </div>
        <div className="space-y-6 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1">
          <History job={job} onAdd={onAddNote} onEdit={onEditNote} onDelete={onDeleteNote} />
        </div>
        {/* The brief stands for the posting; without one, the posting is all there is to read. */}
        <div className="max-w-3xl min-w-0 border-t pt-4">
          <Fold title="Full posting" from={!job.brief}>
            <Posting job={job} onSave={onDescription} />
          </Fold>
        </div>
      </div>
    </div>
  )
}

/** Something that goes to the company. */
function WorkPane({ job, tab, now, typing, busy, onSaveCv, onSaveCover, onRedraft }: Handlers & { job: Job; tab: Exclude<TabId, 'job'>; now: Now; typing: boolean; busy: boolean }) {
  return (
    <div data-scroll className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-4 py-4 lg:px-6">
      {tab === 'cv' && (
        <div className="flex flex-1 flex-col gap-3">
          <CvChecks job={job} />
          <CvSection job={job} busy={busy} onSave={onSaveCv} onRedraft={onRedraft} />
        </div>
      )}
      {tab === 'letter' && <CoverSection job={job} focus={typing} onSave={onSaveCover} />}
      {tab === 'form' && <FormPane job={job} now={now} />}
    </div>
  )
}

function FormPane({ job, now }: { job: Job; now: Now }) {
  const last = job.tries[0]
  if (now.check) return <SendCheck decision={now.check} />
  if (now.stage === 'apply' || (FILLING.includes(job.status) && !isInterrupted(job)))
    return (
      <div className="flex items-start gap-3 text-sm">
        <Loader2Icon className="mt-0.5 size-4 shrink-0 animate-spin motion-reduce:animate-none" />
        <p>
          <span className="font-medium">{now.sending ? 'Sending it…' : 'jobbot is filling in the form.'}</span>{' '}
          {!now.sending && <span className="text-muted-foreground">It takes a few minutes. You can go on with other applications.</span>}
        </p>
      </div>
    )
  if (!last) return null
  return (
    <div className="space-y-4">
      <ApplyTry key={last.id} item={last} />
      {last.has_screenshot && (
        <Fold title="The form as it was left">
          <FormShot applicationId={job.application_id} item={last} />
        </Fold>
      )}
    </div>
  )
}

const POINT = {
  fits: { icon: CheckIcon, tone: 'text-emerald-600 dark:text-emerald-400', says: 'Fits' },
  unsure: { icon: CircleHelpIcon, tone: 'text-amber-600 dark:text-amber-400', says: 'Not sure' },
  against: { icon: XIcon, tone: 'text-red-600 dark:text-red-400', says: 'Does not fit' },
}

/** Whether the job fits the person: point by point when the brief has it, else in the one line of the scoring. */
function Fit({ job }: { job: Job }) {
  const doubts = job.reasons.filter((reason) => DOUBT.test(reason)).map((reason) => reason.replace(DOUBT, ''))
  const fit = job.reasons.filter((reason) => !DOUBT.test(reason) && !reason.startsWith('likely-real')).map((reason) => (/[.!?]$/.test(reason) ? reason : `${reason}.`))
  if (!fit.length && !doubts.length && !job.brief) return null
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold">Does it fit you?</h3>
        <ScoreBadge score={job.score} />
      </div>
      {job.brief ? (
        <ul className="space-y-1.5">
          {(['fits', 'unsure', 'against'] as const).flatMap((kind) =>
            (job.brief?.[kind] ?? []).map((text) => {
              const { icon: Icon, tone, says } = POINT[kind]
              return (
                <li key={text} className="flex gap-2.5 leading-relaxed">
                  <Icon className={cn('mt-1 size-4 shrink-0', tone)} aria-label={says} />
                  <span>{text}</span>
                </li>
              )
            }),
          )}
        </ul>
      ) : (
        <p className="leading-relaxed">{fit.join(' ')}</p>
      )}
      {doubts.length > 0 && (
        <p className="leading-relaxed text-amber-800 dark:text-amber-300">
          <span className="font-medium">About the posting:</span> {doubts.join(' ')}
        </p>
      )}
    </section>
  )
}

/** What the checks found in the CV while it can still be changed: what to fix, skills to be able to back up, then remarks. */
function CvChecks({ job }: { job: Job }) {
  const flags = job.can_edit ? job.risk_flags : []
  const fix = mustFix(flags).filter((flag) => flag !== LETTER_GAP) // the letter's own row says it
  const added = addedSkills(flags)
  const notes = remarks(flags)
  const failed = flags.length > 0 && checksFailed(job)
  if (!fix.length && !added && !notes.length) return null
  return (
    <div className="max-w-4xl space-y-1.5 text-sm">
      {(fix.length > 0 || failed) && (
        <Alert className="mb-3 border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
          <TriangleAlertIcon />
          <AlertTitle>{failed ? 'The checks did not pass this CV' : 'Fix before sending'}</AlertTitle>
          <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
            {fix.length > 0 && (
              <ul className="list-disc pl-4">
                {fix.map((flag) => (
                  <li key={flag}>{flag}</li>
                ))}
              </ul>
            )}
            {failed && fix.length === 0 && 'Read the remarks below before you use it.'}
          </AlertDescription>
        </Alert>
      )}
      {added && (
        <p>
          <span className="font-medium">Skills added for this job:</span> {added}. <span className="text-muted-foreground">They are not in your own files.</span>
        </p>
      )}
      {notes.length > 0 && (
        <Fold title={`${notes.length} remark${notes.length === 1 ? '' : 's'} from the checks`}>
          <ul className="list-disc space-y-1 pl-9 text-muted-foreground">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Fold>
      )}
    </div>
  )
}
