import { ArrowLeftIcon, ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, ExternalLinkIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { InterviewBoard, JobDetail as Job, Note } from '@/api/types'
import { ApplyTries } from '@/components/apply-tries'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { CoverSection } from '@/components/cover-section'
import { CvSection, EDITABLE } from '@/components/cv-section'
import { SectionTitle } from '@/components/section-title'
import { NextStep, type NextStepActions } from '@/components/next-step'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { addedSkills, checksFailed, LETTER_GAP, mustFix, remarks } from '@/lib/flags'
import { formatDate, formatTime, label, sentence, splitHeadings } from '@/lib/format'
import { cn } from '@/lib/utils'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 space-y-2">
      <SectionTitle title={title} />
      {children}
    </section>
  )
}

// As high as what is on screen, less a strip that shows there is more below; higher when what is inside needs it.
const FILL = 'flex flex-col gap-4 @4xl:min-h-[calc(100%-3.5rem)]'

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

type Fold = 'remarks' | 'notes' | 'history'

/** A section that starts closed. Which ones are open is kept while moving between applications. */
function FoldSection({ title, count, open, onToggle, children }: { title: string; count?: number; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  return (
    <section className="border-t">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex w-full cursor-pointer items-center gap-1.5 py-3 text-left text-sm font-medium hover:text-foreground/70"
        >
          <ChevronRightIcon className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-90')} />
          {title}
          {count ? <span className="text-xs text-muted-foreground tabular-nums">{count}</span> : null}
        </button>
      </h3>
      {open && <div className="pb-5 pl-5.5">{children}</div>}
    </section>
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
  onDeleteNote: (noteId: number) => void
  onSaveCv: (text: string) => Promise<boolean>
  onSaveCover: (text: string) => Promise<boolean>
  onRedraft: (master: string, requests: string) => Promise<boolean>
  busy: boolean
}

/** The right side of Applications: everything about the open one, on a single page. */
export function JobDetail({ job, stale, board, onPrev, onNext, onBack, actions, onDescription, onAddNote, onDeleteNote, onSaveCv, onSaveCover, onRedraft, busy }: Props) {
  const [folds, setFolds] = useState<Fold[]>([])
  const [editingCover, setEditingCover] = useState<number | null>(null) // the application whose letter is being edited
  const fold = (id: Fold) => ({
    open: folds.includes(id),
    onToggle: () => setFolds((open) => (open.includes(id) ? open.filter((x) => x !== id) : [...open, id])),
  })
  // "likely-real" only repeats that the ghost risk is low.
  const reasons = (job?.reasons ?? []).filter((reason) => !reason.startsWith('likely-real')).map((reason) => (/[.!?]$/.test(reason) ? reason : `${reason}.`))
  const form = job && job.tries.length > 0 && (
    <Section title="Application form">
      <div className="max-w-3xl wrap-anywhere">
        <ApplyTries applicationId={job.application_id} tries={job.tries} />
      </div>
    </Section>
  )
  const summary = job && <Summary job={job} reasons={reasons} fold={fold('remarks')} />
  // The CV and the job it is for, next to each other when there is room.
  const cvAndJob = job && (
    <div className={cn('grid flex-1 gap-6', job.has_cv && '@4xl:grid-cols-[3fr_2fr]')}>
      {job.has_cv && <CvSection key={job.application_id} job={job} busy={busy} onSave={onSaveCv} onRedraft={onRedraft} />}
      <section className="flex min-w-0 flex-col gap-2">
        <SectionTitle title="Job description" />
        {job.description ? (
          // Descriptions are Markdown from the job sites; a pasted one keeps its line breaks.
          // Beside the CV it is as high as the CV: contain keeps its own length out of the row's height.
          <article
            className={cn(
              'prose prose-sm prose-neutral max-w-3xl text-foreground/90 dark:prose-invert prose-headings:text-sm prose-headings:font-semibold [&_li]:my-0.5 [&_p]:whitespace-pre-line',
              job.has_cv && 'max-h-96 overflow-y-auto rounded-lg border px-4 py-3 @4xl:max-h-none @4xl:max-w-none @4xl:flex-1 @4xl:[contain:size]',
            )}
          >
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{splitHeadings(job.description)}</ReactMarkdown>
          </article>
        ) : job.enriched ? (
          <PasteDescription onSave={onDescription} />
        ) : (
          <div className="text-sm text-muted-foreground">No description yet: the next run reads it from the posting.</div>
        )}
      </section>
    </div>
  )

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

      {!job ? (
        <div className="flex flex-1 items-center justify-center p-10 text-center text-sm text-muted-foreground">The application you pick shows here.</div>
      ) : (
        <>
          <header className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-4 lg:px-6">
            <div className="min-w-0 flex-1 basis-72">
              <div className="text-sm font-medium text-foreground/70">{job.company}</div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <h2 className="text-xl leading-snug font-semibold">{job.title}</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <ScoreBadge score={job.score} />
                  <StatusBadge status={job.status} />
                  {job.closed && <span className="text-xs text-destructive">closed</span>}
                  {job.ghost_risk && job.ghost_risk !== 'low' && <span className="text-xs text-amber-700 dark:text-amber-300">ghost risk {job.ghost_risk}</span>}
                </div>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                <span>
                  {[
                    job.location,
                    job.salary,
                    sentence(job.platform),
                    job.ats !== 'unknown' && job.ats !== job.platform ? label(job.ats) : null,
                    `found ${formatDate(job.discovered_at)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <PageAway href={job.url}>Posting</PageAway>
                {job.apply_url && job.apply_url !== job.url && <PageAway href={job.apply_url}>Apply page</PageAway>}
              </div>
            </div>
            <NextStep job={job} board={board} busy={busy} onEditCover={() => setEditingCover(job.application_id)} {...actions} />
          </header>

          {/* Keyed: each application starts from the top. */}
          <div key={job.application_id} className="@container min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-5 lg:px-6">
            {job.status === 'ready' && form ? (
              <>
                {summary}
                {form}
                <div className={FILL}>{cvAndJob}</div>
              </>
            ) : (
              <div className={cn(job.has_cv && FILL)}>
                {summary}
                {cvAndJob}
              </div>
            )}

            {(job.cover_text || job.has_cover) && (
              <Section title="Cover letter">
                <CoverSection
                  job={job}
                  editing={editingCover === job.application_id}
                  onEditing={(on) => setEditingCover(on ? job.application_id : null)}
                  onSave={onSaveCover}
                />
              </Section>
            )}

            {job.status !== 'ready' && form}

            <div className="max-w-3xl border-b">
              <FoldSection title="Notes" count={job.notes.length} {...fold('notes')}>
                <Notes notes={job.notes} onAdd={onAddNote} onDelete={onDeleteNote} />
              </FoldSection>
              <FoldSection title="History" count={job.events.length} {...fold('history')}>
                <ol className="relative space-y-3 border-l pl-4">
                  {job.events.map((event) => (
                    <li key={event.id} className="text-sm">
                      <span className="absolute -left-1 mt-1.5 size-2 rounded-full bg-border" />
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium">{sentence(event.to_status)}</span>
                        <span className="text-xs text-muted-foreground">
                          {formatTime(event.created_at)} · {event.actor}
                        </span>
                      </div>
                      {event.note && <div className="text-xs text-muted-foreground">{event.note}</div>}
                    </li>
                  ))}
                </ol>
              </FoldSection>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

/** Why it scored so, and what the checks found while it can still be changed: what to fix, skills to be able to back up, then remarks. */
function Summary({ job, reasons, fold }: { job: Job; reasons: string[]; fold: { open: boolean; onToggle: () => void } }) {
  const flags = EDITABLE.includes(job.status) ? job.risk_flags : []
  const fix = mustFix(flags).filter((flag) => flag !== LETTER_GAP || job.status !== 'ready') // Next step says it
  const added = addedSkills(flags)
  const notes = remarks(flags)
  const failed = flags.length > 0 && checksFailed(job)
  if (!reasons.length && !fix.length && !added && !notes.length) return null
  return (
    <div className="max-w-4xl space-y-1.5 text-sm">
      {(fix.length > 0 || failed) && (
        <Alert className="mb-3 border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
          <TriangleAlertIcon />
          <AlertTitle>{failed ? 'The checks did not pass this CV' : 'Fix before sending'}</AlertTitle>
          <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
            <ul className="list-disc pl-4">
              {[...fix, ...(failed ? notes : [])].map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {reasons.length > 0 && (
        <p>
          <span className="font-medium">Why this score:</span> {reasons.join(' ')}
        </p>
      )}
      {added && (
        <p>
          <span className="font-medium">Skills added for this job:</span> {added}. <span className="text-muted-foreground">They are not in your own files.</span>
        </p>
      )}
      {!failed && notes.length > 0 && (
        <div>
          <button type="button" aria-expanded={fold.open} onClick={fold.onToggle} className="flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground">
            <ChevronRightIcon className={cn('size-4 transition-transform', fold.open && 'rotate-90')} />
            {notes.length} remark{notes.length === 1 ? '' : 's'} from the checks
          </button>
          {fold.open && (
            <ul className="mt-1.5 list-disc space-y-1 pl-9 text-muted-foreground">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
        </div>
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

/** What the person writes down about an application, newest first. */
function Notes({ notes, onAdd, onDelete }: { notes: Note[]; onAdd: (text: string) => Promise<boolean>; onDelete: (id: number) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  async function add() {
    setBusy(true)
    if (await onAdd(text.trim())) setText('')
    setBusy(false)
  }
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <Textarea
          aria-label="New note"
          rows={2}
          placeholder="A call, an interview question, what salary came up…"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) add()
          }}
        />
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy || !text.trim()} onClick={add}>
            Add note
          </Button>
          <span className="text-xs text-muted-foreground">
            <Kbd>⌘</Kbd> <Kbd>Enter</Kbd>
          </span>
        </div>
      </div>
      {notes.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {notes.map((note) => (
            <li key={note.id} className="group flex items-start gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm whitespace-pre-wrap">{note.text}</p>
                <p className="text-xs text-muted-foreground">{formatTime(note.created_at)}</p>
              </div>
              <Button variant="ghost" size="icon-sm" aria-label="Delete note" className="opacity-60 group-hover:opacity-100" onClick={() => onDelete(note.id)}>
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
