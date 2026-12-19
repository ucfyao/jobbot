import { CheckIcon, ExternalLinkIcon, FileTextIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { coverUrl, cvUrl } from '@/api/client'
import type { JobDetail, Outcome, Status } from '@/api/types'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { formatTime, label, sentence } from '@/lib/format'

// News the person can record from each status (domain/state.py allows these moves).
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

interface Props {
  job: JobDetail | null
  onClose: () => void
  onReview: (decision: 'ready' | 'skip') => void
  onOutcome: (outcome: Outcome, note: string) => void
}

export function JobSheet({ job, onClose, onReview, onOutcome }: Props) {
  const [note, setNote] = useState('')
  const outcomes = job ? (OUTCOMES[job.status] ?? []) : []
  return (
    <Sheet open={job !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-xl">
        {job && (
          <>
            <SheetHeader className="gap-1.5 border-b p-6">
              <SheetDescription className="font-medium text-foreground/70">{job.company}</SheetDescription>
              <SheetTitle className="pr-6 text-xl leading-snug">{job.title}</SheetTitle>
              <div className="text-sm text-muted-foreground">
                {[job.location, job.salary, label(job.platform), job.ats !== 'unknown' && job.ats !== job.platform ? label(job.ats) : null]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-2">
                <ScoreBadge score={job.score} />
                <StatusBadge status={job.status} />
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
            </SheetHeader>

            {(job.status === 'drafted' || outcomes.length > 0) && (
              <div className="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-6 py-3">
                {job.status === 'drafted' && (
                  <>
                    <Button size="sm" onClick={() => onReview('ready')}>
                      <CheckIcon /> Ready to apply
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => onReview('skip')}>
                      <XIcon /> Skip
                    </Button>
                    <span className="text-xs text-muted-foreground">Ready ones get a cover letter.</span>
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
                        className="capitalize"
                        onClick={() => {
                          onOutcome(outcome, note)
                          setNote('')
                        }}
                      >
                        {outcome === 'submitted' ? 'I sent it' : outcome}
                      </Button>
                    ))}
                  </>
                )}
              </div>
            )}

            <ScrollArea className="min-h-0 flex-1">
              <div className="space-y-6 p-6">
                {job.risk_flags.length > 0 && (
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

                {(job.has_cv || job.has_cover) && (
                  <Section title="Documents">
                    <div className="flex flex-wrap items-center gap-2">
                      {job.has_cv && (
                        <Button variant="outline" size="sm" asChild>
                          <a href={cvUrl(job.application_id)} target="_blank" rel="noreferrer">
                            <FileTextIcon /> Tailored CV
                          </a>
                        </Button>
                      )}
                      {job.has_cover && (
                        <Button variant="outline" size="sm" asChild>
                          <a href={coverUrl(job.application_id)} target="_blank" rel="noreferrer">
                            <FileTextIcon /> Cover letter
                          </a>
                        </Button>
                      )}
                      {job.master && <span className="text-xs text-muted-foreground">from master “{job.master}”</span>}
                    </div>
                  </Section>
                )}

                {job.reasons.length > 0 && (
                  <Section title="Why this score">
                    <ul className="list-disc space-y-1 pl-4 text-sm">
                      {job.reasons.map((reason) => (
                        <li key={reason}>{reason}</li>
                      ))}
                    </ul>
                  </Section>
                )}

                {job.cover_text && (
                  <Section title="Cover letter">
                    <div className="rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed whitespace-pre-wrap">
                      {job.cover_text}
                    </div>
                  </Section>
                )}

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

                <Separator />

                <Section title="Description">
                  <div className="text-sm leading-relaxed whitespace-pre-wrap text-foreground/90">
                    {job.description || 'No description yet (enrich fetches it).'}
                  </div>
                </Section>
              </div>
            </ScrollArea>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
