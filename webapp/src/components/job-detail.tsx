import { ArrowLeftIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, CircleCheckIcon, CircleDashedIcon, CircleHelpIcon, CircleIcon, ExternalLinkIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { InterviewBoard, JobDetail as Job } from '@/api/types'
import { ActivityLog, Notes } from '@/components/activity'
import { ApplyTry, Fold, FormShot } from '@/components/apply-tries'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { CoverSection } from '@/components/cover-section'
import { CvSection, EDITABLE } from '@/components/cv-section'
import { NextStep, type NextStepActions, Standing } from '@/components/next-step'
import { SectionTitle } from '@/components/section-title'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { addedSkills, checksFailed, LETTER_GAP, mustFix, remarks } from '@/lib/flags'
import { formatDate, label, sentence, splitHeadings } from '@/lib/format'
import { cn } from '@/lib/utils'
import { canApply, type Material, type MaterialRow, materialRows } from '@/lib/workbench'

const DOUBT = /^(caution|suspicious|likely-fake|ghost)[^:]*: */i // how the scoring starts a line on a posting it doubts

function PageAway({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 rounded-sm font-medium text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:py-2"
    >
      {children} <ExternalLinkIcon className="size-3.5" />
    </a>
  )
}

interface Props {
  job: Job | null
  stale: boolean // the next application is loading: this is still the one before it
  board: InterviewBoard | null // the stage of a sent application, and where it may go
  onPrev: (() => void) | null
  onNext: (() => void) | null
  onBack: () => void // narrow screens: back to the list
  actions: NextStepActions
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
      <div className="flex items-center gap-1 border-b px-2 py-1.5 lg:hidden">
        <Button variant="ghost" size="sm" className="mr-auto" onClick={onBack}>
          <ArrowLeftIcon /> Applications
        </Button>
        <Button variant="ghost" size="icon-sm" disabled={!onPrev} onClick={() => onPrev?.()} aria-label="Previous application">
          <ChevronUpIcon />
        </Button>
        <Button variant="ghost" size="icon-sm" disabled={!onNext} onClick={() => onNext?.()} aria-label="Next application">
          <ChevronDownIcon />
        </Button>
      </div>

      {job ? (
        <Workbench key={job.application_id} job={job} {...rest} />
      ) : (
        <div className="flex flex-1 items-center justify-center p-10 text-center text-sm text-muted-foreground">The application you pick shows here.</div>
      )}
    </div>
  )
}

const WORK: Record<Material, string> = { cv: 'CV', letter: 'Cover letter', answers: 'Form answers' }

/** First a brief: what the job is, whether it fits, what is left to do. Working on something that goes out takes the
 * whole pane, with the posting beside it, and leads back to the brief. */
function Workbench({ job, board, actions, onDescription, onAddNote, onEditNote, onDeleteNote, onSaveCv, onSaveCover, onRedraft, busy }: Omit<Props, 'job' | 'stale' | 'onPrev' | 'onNext' | 'onBack'> & { job: Job }) {
  const [work, setWork] = useState<Material | null>(null)
  const [opened, setOpened] = useState<Material[]>([]) // these stay in the page, so an edit is not lost by going back
  const [editingCover, setEditingCover] = useState(false)
  const rows = materialRows(job)
  const current = rows.some((row) => row.id === work) ? work : null

  function act(row: MaterialRow) {
    if (row.action === 'write') return actions.onWriteCover()
    if (row.action === 'dry run') return actions.onApply(true)
    if (row.action === 'edit') setEditingCover(true)
    setOpened([...new Set([...opened, row.id])])
    setWork(row.id)
  }
  /** Saved: this one is done, so back to what is left. */
  const thenBack = (save: (text: string) => Promise<boolean>) => async (text: string) => {
    const saved = await save(text)
    if (saved) setWork(null)
    return saved
  }

  const last = job.tries[0]
  const content: Record<Material, () => React.ReactNode> = {
    cv: () => (
      <div className="flex flex-1 flex-col gap-3">
        <CvChecks job={job} />
        <CvSection job={job} busy={busy} onSave={thenBack(onSaveCv)} onRedraft={onRedraft} />
      </div>
    ),
    letter: () => <CoverSection job={job} editing={editingCover} onEditing={setEditingCover} onSave={thenBack(onSaveCover)} />,
    answers: () =>
      last && (
        <div className="space-y-4">
          <ApplyTry key={last.id} item={last} />
          {last.has_screenshot && (
            <Fold title="The form as it was left">
              <FormShot applicationId={job.application_id} item={last} />
            </Fold>
          )}
        </div>
      ),
  }

  return (
    <>
      <div className={cn('flex min-h-0 flex-1 flex-col', !current && 'hidden')}>
        <header className="flex items-center gap-3 border-b px-2 py-2 lg:px-4">
          <Button variant="ghost" size="sm" onClick={() => setWork(null)}>
            <ArrowLeftIcon /> Back
          </Button>
          <h2 className="min-w-0 truncate text-sm">
            <span className="font-semibold">{current && WORK[current]}</span>
            <span className="text-muted-foreground"> for {job.title} at {job.company}</span>
          </h2>
        </header>
        <div className="@container min-h-0 flex-1">
          <div className="grid h-full grid-rows-[minmax(0,1fr)] @4xl:grid-cols-[3fr_2fr]">
            <div className="flex min-h-0 min-w-0 flex-col overflow-y-auto px-4 py-4 lg:px-6">
              {/* Without room beside it, the posting is a fold above. */}
              <div className="mb-4 @4xl:hidden">
                <Fold title="The posting">
                  <Description job={job} onSave={onDescription} />
                </Fold>
              </div>
              {opened.map((id) => (
                <div key={id} className={cn('flex-1 flex-col', id === current ? 'flex' : 'hidden')}>
                  {rows.some((row) => row.id === id) && content[id]()}
                </div>
              ))}
            </div>
            <aside aria-label="The posting" className="hidden min-h-0 space-y-4 overflow-y-auto border-l px-5 py-4 @4xl:block">
              <SectionTitle title="The posting" />
              <Description job={job} onSave={onDescription} />
            </aside>
          </div>
        </div>
      </div>

      <div className={cn('flex min-h-0 flex-1 flex-col', current && 'hidden')}>
        <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-4 lg:px-6">
          <div className="min-w-0 flex-1 basis-60">
            <div className="text-sm font-medium text-foreground/70">{job.company}</div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-xl leading-snug font-semibold">{job.title}</h2>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={job.status} />
                {job.closed && <span className="text-xs text-destructive">closed</span>}
                {job.ghost_risk && job.ghost_risk !== 'low' && <span className="text-xs text-amber-700 dark:text-amber-300">ghost risk {job.ghost_risk}</span>}
              </div>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span>
                {[
                  job.location,
                  job.salary ?? 'pay not stated',
                  ...(job.brief?.facts ?? []),
                  sentence(job.platform),
                  job.ats !== 'unknown' && job.ats !== job.platform ? label(job.ats) : null,
                  `found ${formatDate(job.discovered_at)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <PageAway href={job.url}>Posting</PageAway>
            </div>
          </div>
          <NextStep job={job} board={board} busy={busy} {...actions} />
        </header>

        <div className="@container min-h-0 flex-1 overflow-y-auto px-4 py-5 lg:px-6">
          <div className="grid gap-x-10 gap-y-6 @4xl:grid-cols-[minmax(0,1fr)_20rem] @4xl:grid-rows-[auto_1fr] @6xl:grid-cols-[minmax(0,48rem)_minmax(20rem,28rem)] @6xl:gap-x-16">
            <div className="max-w-3xl space-y-6">
              <Standing job={job} board={board} />
              {job.brief && (
                <section className="space-y-1.5">
                  <h3 className="text-sm font-semibold">What it is</h3>
                  <p className="leading-relaxed">{job.brief.what}</p>
                </section>
              )}
              <Fit job={job} />
            </div>
            <div className="space-y-6 @4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1">
              {rows.length > 0 && <Materials rows={rows} busy={busy} main={job.status === 'ready' && !canApply(job)} onAct={act} />}
              <Notes notes={job.notes} onAdd={onAddNote} onEdit={onEditNote} onDelete={onDeleteNote} />
              <Fold title="History">
                <ActivityLog job={job} />
              </Fold>
            </div>
            {/* The brief stands for the posting; without one, the posting is all there is to read. */}
            <div className="max-w-3xl min-w-0 border-t pt-4">
              <Fold title="Full posting" from={!job.brief}>
                <Description job={job} onSave={onDescription} />
              </Fold>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

/** What goes out, a row each. The first that waits for the person has the filled button. */
function Materials({ rows, busy, main, onAct }: { rows: MaterialRow[]; busy: boolean; main: boolean; onAct: (row: MaterialRow) => void }) {
  const next = main ? rows.find((row) => row.todo)?.id : undefined
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">What you send</h3>
      <ul className="divide-y rounded-lg border">
        {rows.map((row) => {
          const done = !row.todo && row.action !== null && row.done !== false
          const Icon = row.todo ? CircleIcon : done ? CircleCheckIcon : CircleDashedIcon
          return (
            <li key={row.id} className="flex items-center gap-3 px-3 py-2.5 text-sm">
              <Icon className={cn('size-4 shrink-0', row.todo ? 'text-amber-600 dark:text-amber-400' : done ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground')} aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{row.title}</div>
                <div className={cn('text-xs', row.todo ? 'text-amber-800 dark:text-amber-300' : 'text-muted-foreground')}>{row.state}</div>
              </div>
              {row.action && (
                <Button
                  size="sm"
                  variant={row.id === next ? 'default' : row.todo ? 'outline' : 'ghost'}
                  disabled={busy && (row.action === 'write' || row.action === 'dry run')}
                  aria-label={`${row.button}: ${row.title}`}
                  onClick={() => onAct(row)}
                >
                  {row.button}
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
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

/** The posting. Descriptions are Markdown from the job sites; a pasted one keeps its line breaks. */
function Description({ job, onSave }: { job: Job; onSave: Props['onDescription'] }) {
  if (!job.description) return job.enriched ? <PasteDescription onSave={onSave} /> : <div className="text-sm text-muted-foreground">No description yet: the next run reads it from the posting.</div>
  return (
    <article className="prose prose-sm prose-neutral max-w-3xl min-w-0 wrap-anywhere text-foreground/90 dark:prose-invert prose-headings:text-sm prose-headings:font-semibold [&_li]:my-0.5 [&_p]:whitespace-pre-line [&>:first-child]:mt-0">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{splitHeadings(job.description)}</ReactMarkdown>
    </article>
  )
}

/** What the checks found in the CV while it can still be changed: what to fix, skills to be able to back up, then remarks. */
function CvChecks({ job }: { job: Job }) {
  const flags = EDITABLE.includes(job.status) ? job.risk_flags : []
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

/** For a job jobbot could not read: scoring needs a description, so the person pastes it. */
function PasteDescription({ onSave }: { onSave: (text: string) => Promise<void> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    await onSave(text.trim())
    setBusy(false)
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">jobbot could not read this posting, so it is not scored. Paste the description from the posting.</p>
      <Textarea aria-label="Job description" rows={6} className="max-h-72" value={text} onChange={(e) => setText(e.target.value)} />
      <Button size="sm" disabled={busy || !text.trim()} onClick={save}>
        Save description
      </Button>
    </div>
  )
}
