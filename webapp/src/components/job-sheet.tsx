import { CheckIcon, ChevronDownIcon, ChevronUpIcon, ExternalLinkIcon, FileTextIcon, Trash2Icon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { coverUrl } from '@/api/client'
import type { JobDetail, Note, Outcome, Status } from '@/api/types'
import { ApplyTries } from '@/components/apply-tries'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { CvTab } from '@/components/cv-tab'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatTime, label, sentence } from '@/lib/format'

// News the person can record from each status (domain/state.py allows these moves).
const ROUNDS: Record<string, string> = { screening: 'Screening', assessment: 'Assessment', interviews: 'Interviews', final: 'Final round' }

// Sent: in front of an employer, so the checks before sending no longer apply.
const SENT: Status[] = ['submitted', 'replied', 'interview', 'rejected', 'offer', 'ghosted']

const OUTCOMES: Partial<Record<Status, Outcome[]>> = {
  needs_manual: ['submitted'],
  submitted: ['replied', 'interview', 'rejected', 'offer'],
  ghosted: ['replied', 'interview', 'rejected'],
  replied: ['interview', 'rejected', 'offer'],
  interview: ['rejected', 'offer'],
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>
      {children}
    </section>
  )
}

function Hint({ keys, children }: { keys: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        <Kbd>{keys}</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

interface Props {
  job: JobDetail | null
  position: { index: number; total: number } | null
  onPrev: (() => void) | null
  onNext: (() => void) | null
  onClose: () => void
  onReview: (decision: 'ready' | 'skip') => void
  onOutcome: (outcome: Outcome, note: string) => void
  onDescription: (text: string) => Promise<void>
  onAddNote: (text: string) => Promise<boolean>
  onDeleteNote: (noteId: number) => void
  onSaveCv: (text: string) => Promise<boolean>
  onRedraft: (master: string, requests: string) => Promise<boolean>
  busy: boolean
}

export function JobSheet({ job, position, onPrev, onNext, onClose, onReview, onOutcome, onDescription, onAddNote, onDeleteNote, onSaveCv, onRedraft, busy }: Props) {
  const [note, setNote] = useState('')
  const [tab, setTab] = useState('overview')
  const outcomes = job ? (OUTCOMES[job.status] ?? []) : []
  const hasCover = Boolean(job?.cover_text || job?.has_cover)
  const shown = tab === 'cv' && !job?.has_cv ? 'overview' : tab === 'cover' && !hasCover ? 'overview' : tab

  return (
    // Not modal: the list stays visible and clickable beside it, to move between applications.
    <Sheet open={job !== null} modal={false} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        className="w-full gap-0 p-0 shadow-2xl data-[side=right]:sm:max-w-2xl"
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {job && (
          <Tabs value={shown} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col gap-0">
            <SheetHeader className="gap-1.5 border-b p-6 pb-0">
              <div className="flex items-center gap-1 pr-8 text-xs text-muted-foreground">
                {position && (
                  <span className="tabular-nums">
                    {position.index + 1} of {position.total}
                  </span>
                )}
                <Hint keys="K">
                  <Button variant="ghost" size="icon-xs" disabled={!onPrev} onClick={() => onPrev?.()} aria-label="Previous application">
                    <ChevronUpIcon />
                  </Button>
                </Hint>
                <Hint keys="J">
                  <Button variant="ghost" size="icon-xs" disabled={!onNext} onClick={() => onNext?.()} aria-label="Next application">
                    <ChevronDownIcon />
                  </Button>
                </Hint>
              </div>
              <SheetDescription className="font-medium text-foreground/70">{job.company}</SheetDescription>
              <SheetTitle className="pr-6 text-xl leading-snug">{job.title}</SheetTitle>
              <div className="text-sm text-muted-foreground">
                {[job.location, job.salary, sentence(job.platform), job.ats !== 'unknown' && job.ats !== job.platform ? label(job.ats) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <ScoreBadge score={job.score} />
                <StatusBadge status={job.status} />
                {job.status === 'interview' && job.stage && <span className="text-xs text-muted-foreground">{ROUNDS[job.stage]}</span>}
                {job.ghost_risk && <span className="text-xs text-muted-foreground">ghost risk {job.ghost_risk}</span>}
                <div className="ml-auto flex gap-1">
                  <Button variant="ghost" size="sm" asChild>
                    <a href={job.url} target="_blank" rel="noreferrer">
                      Posting <ExternalLinkIcon />
                    </a>
                  </Button>
                  {job.apply_url && job.apply_url !== job.url && (
                    <Button variant="ghost" size="sm" asChild>
                      <a href={job.apply_url} target="_blank" rel="noreferrer">
                        Apply page <ExternalLinkIcon />
                      </a>
                    </Button>
                  )}
                </div>
              </div>
              <TabsList variant="line" className="mt-2 -mb-px">
                <TabsTrigger value="overview">Overview</TabsTrigger>
                <TabsTrigger value="cv" disabled={!job.has_cv}>
                  CV
                </TabsTrigger>
                <TabsTrigger value="cover" disabled={!hasCover}>
                  Cover letter
                </TabsTrigger>
              </TabsList>
            </SheetHeader>

            {(job.status === 'drafted' || outcomes.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-6 py-3">
                {job.status === 'drafted' && (
                  <>
                    <Hint keys="R">
                      <Button size="sm" onClick={() => onReview('ready')}>
                        <CheckIcon /> Ready to apply
                      </Button>
                    </Hint>
                    <Hint keys="S">
                      <Button size="sm" variant="outline" onClick={() => onReview('skip')}>
                        <XIcon /> Skip
                      </Button>
                    </Hint>
                    <span className="text-xs text-muted-foreground">Ready ones get a cover letter, then the next one opens.</span>
                  </>
                )}
                {outcomes.length > 0 && (
                  <>
                    <Input
                      className="h-8 min-w-40 flex-1 bg-background"
                      placeholder="Note (optional)"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                    {outcomes.map((outcome) => (
                      <Button
                        key={outcome}
                        size="sm"
                        variant={outcome === 'submitted' ? 'default' : 'outline'}
                        onClick={() => {
                          onOutcome(outcome, note)
                          setNote('')
                        }}
                      >
                        {outcome === 'submitted' ? 'I sent it' : sentence(outcome)}
                      </Button>
                    ))}
                  </>
                )}
              </div>
            )}

            <TabsContent value="overview" className="min-h-0 flex-1">
              <ScrollArea className="h-full">
                <div className="space-y-6 p-6">
                  {job.risk_flags.length > 0 && !SENT.includes(job.status) && (
                    <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
                      <TriangleAlertIcon />
                      <AlertTitle>Check before sending</AlertTitle>
                      <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
                        <ul className="list-disc pl-4">
                          {job.risk_flags.map((flag) => (
                            <li key={flag}>{flag}</li>
                          ))}
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}

                  {job.reasons.length > 0 && (
                    <Section title="Why this score">
                      <ul className="list-disc space-y-1 pl-4 text-sm">
                        {job.reasons.map((reason) => (
                          <li key={reason}>{reason}</li>
                        ))}
                      </ul>
                      {job.master && (
                        <p className="text-xs text-muted-foreground">
                          {job.has_cv ? 'Tailored from' : 'Scored against'} master “{job.master}”
                        </p>
                      )}
                    </Section>
                  )}

                  {job.tries.length > 0 && (
                    <Section title="Application form">
                      <ApplyTries applicationId={job.application_id} tries={job.tries} />
                    </Section>
                  )}

                  <Section title="Notes">
                    <Notes key={job.application_id} notes={job.notes} onAdd={onAddNote} onDelete={onDeleteNote} />
                  </Section>

                  <Section title="History">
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
                  </Section>

                  <Section title="Description">
                    {job.description ? (
                      // Descriptions are Markdown from the job sites; a pasted one keeps its line breaks.
                      <article className="prose prose-sm prose-neutral max-w-none text-foreground/90 dark:prose-invert prose-headings:text-sm prose-headings:font-semibold [&_li]:my-0.5 [&_p]:whitespace-pre-line">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{job.description}</ReactMarkdown>
                      </article>
                    ) : job.enriched ? (
                      <PasteDescription key={job.application_id} onSave={onDescription} />
                    ) : (
                      <div className="text-sm text-muted-foreground">No description yet: the next run reads it from the posting.</div>
                    )}
                  </Section>
                </div>
              </ScrollArea>
            </TabsContent>

            <TabsContent value="cv" className="flex min-h-0 flex-1 flex-col">
              {job.has_cv && <CvTab key={job.application_id} job={job} busy={busy} onSave={onSaveCv} onRedraft={onRedraft} />}
            </TabsContent>

            <TabsContent value="cover" className="min-h-0 flex-1">
              <ScrollArea className="h-full">
                <div className="space-y-3 p-6">
                  {job.cover_text && (
                    <div className="rounded-lg border bg-muted/30 p-5 text-sm leading-relaxed whitespace-pre-wrap">{job.cover_text}</div>
                  )}
                  {job.has_cover && (
                    <Button variant="outline" size="sm" asChild>
                      <a href={coverUrl(job.application_id)} target="_blank" rel="noreferrer">
                        <FileTextIcon /> Cover letter PDF
                      </a>
                    </Button>
                  )}
                </div>
              </ScrollArea>
            </TabsContent>
          </Tabs>
        )}
      </SheetContent>
    </Sheet>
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
