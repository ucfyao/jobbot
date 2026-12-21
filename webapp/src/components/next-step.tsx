import { CheckIcon, EllipsisIcon, ExternalLinkIcon, PencilIcon, PlayIcon, RotateCcwIcon, SendIcon, Undo2Icon, XIcon } from 'lucide-react'
import type { InterviewBoard, JobDetail, Lane, Outcome, ReviewDecision } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { answersToCheck } from '@/components/apply-tries'
import { coverHasGap, whyHere } from '@/lib/flags'
import { ago, targets } from '@/lib/sent'

export interface NextStepActions {
  onReview: (decision: ReviewDecision) => void
  onRestore: () => void
  onApply: (dryRun: boolean) => void
  onWriteCover: () => void
  onOutcome: (outcome: Outcome) => void
  onMove: (lane: Lane) => void
}

interface Props extends NextStepActions {
  job: JobDetail
  board: InterviewBoard | null // the stage of a sent application, and where it may go
  busy: boolean // a run is going: another cannot start
  onEditCover: () => void
}

function Hint({ keys, text, children }: { keys: string; text?: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>
        {text} <Kbd>{keys}</Kbd>
      </TooltipContent>
    </Tooltip>
  )
}

/** Two parts of the header's wrapping row: the buttons, beside the job, and under both what they are about. */
function Bar({ title, text, children }: { title?: string; text?: string; children?: React.ReactNode }) {
  return (
    <>
      {children && (
        <div role="group" aria-label="Next step" className="flex flex-wrap items-center gap-2">
          {children}
        </div>
      )}
      {title && (
        <p className="max-h-32 basis-full overflow-y-auto rounded-md bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{title}</span>
          {text && <span className="ml-2">{text}</span>}
        </p>
      )}
    </>
  )
}

/** The one thing to do with the open application, and the buttons to do it. */
export function NextStep({ job, board, busy, onEditCover, onReview, onRestore, onApply, onWriteCover, onOutcome, onMove }: Props) {
  const skip = (
    <Button size="sm" variant="outline" onClick={() => onReview('skip')}>
      <XIcon /> Skip
    </Button>
  )

  switch (job.status) {
    case 'discovered':
    case 'scored':
      return (
        <Bar title="Nothing to do yet" text={job.status === 'scored' ? 'The next run drafts a CV for it.' : 'The next run reads and scores it.'}>
          {skip}
        </Bar>
      )

    case 'gated_out':
      return <Bar title="Left out" text="It did not pass scoring, so no CV was drafted." />

    case 'drafted':
      return (
        <Bar>
          <Hint keys="S">{skip}</Hint>
          <Hint keys="R" text="It gets a cover letter. Then you send it.">
            <Button size="sm" onClick={() => onReview('ready')}>
              <CheckIcon /> Ready to apply
            </Button>
          </Hint>
        </Bar>
      )

    case 'ready':
      return <ReadyStep {...{ job, busy, onEditCover, onReview, onApply, onWriteCover, onOutcome }} />

    case 'filling':
    case 'awaiting_submit':
      return <Bar title="The form is being filled" text="Follow it in the run log below." />

    case 'needs_manual':
    case 'blocked':
      return (
        <Bar title={job.status === 'blocked' ? 'jobbot could not get through the form' : 'This one needs you'} text={whyHere(job) || 'Apply on the site, then record it here.'}>
          {skip}
          {job.has_cv && (
            <Button size="sm" variant="outline" onClick={() => onReview('ready')}>
              <RotateCcwIcon /> Try again
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => onOutcome('submitted')}>
            <CheckIcon /> I sent it
          </Button>
          <Button size="sm" asChild>
            <a href={job.apply_url || job.url} target="_blank" rel="noreferrer">
              Open the form <ExternalLinkIcon />
            </a>
          </Button>
        </Bar>
      )

    case 'skipped':
      return (
        <Bar title="Skipped" text={whyHere(job)}>
          <Button size="sm" variant="outline" onClick={onRestore}>
            <Undo2Icon /> Undo skip
          </Button>
        </Bar>
      )

    default:
      return <SentStep {...{ job, board, onOutcome, onMove }} />
  }
}

function ReadyStep({ job, busy, onEditCover, onReview, onApply, onWriteCover, onOutcome }: Pick<Props, 'job' | 'busy' | 'onEditCover' | 'onReview' | 'onApply' | 'onWriteCover' | 'onOutcome'>) {
  const gap = coverHasGap(job)
  const last = job.tries[0]
  const tried = last?.result === 'dry_run' || last?.result === 'declined'
  const toCheck = tried ? answersToCheck(last).length : 0

  const [title, text] = job.closed
    ? ['The posting is closed', 'It can no longer be sent.']
    : gap
      ? ['The cover letter has a gap to fill in', 'Until you fill it in, the letter is left out of the form.']
      : !job.has_cover
        ? busy
          ? ['Waiting for its cover letter', 'It is written when the current run gets to it.']
          : ['It has no cover letter yet', 'Write one, or apply without it.']
        : tried
          ? ['Ready to send', toCheck ? `A dry run filled the form. Check ${toCheck} answer${toCheck === 1 ? '' : 's'} below first.` : 'A dry run filled the form.']
          : ['Ready to apply', 'A dry run fills the form and sends nothing. Apply asks you before it sends.']
  const fix = gap || !job.has_cover
  return (
    <Bar title={title} text={text}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label="More actions">
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onSelect={() => onReview('draft')}>Back to review</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onOutcome('submitted')}>I sent it myself</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onReview('skip')}>Skip</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {!job.closed && (
        <>
          <Button size="sm" variant={fix || tried ? 'outline' : 'default'} disabled={busy} onClick={() => onApply(true)}>
            <PlayIcon /> {tried ? 'Dry run again' : 'Dry run'}
          </Button>
          <Button size="sm" variant={!fix && tried ? 'default' : 'outline'} disabled={busy} onClick={() => onApply(false)}>
            <SendIcon /> Apply
          </Button>
          {gap ? (
            <Button size="sm" onClick={onEditCover}>
              <PencilIcon /> Fill in the letter
            </Button>
          ) : (
            !job.has_cover && (
              <Button size="sm" disabled={busy} onClick={onWriteCover}>
                <PencilIcon /> Write the letter
              </Button>
            )
          )}
        </>
      )}
    </Bar>
  )
}

function SentStep({ job, board, onOutcome, onMove }: Pick<Props, 'job' | 'board' | 'onOutcome' | 'onMove'>) {
  const lane = board?.lanes.find((l) => l.cards.some((c) => c.application_id === job.application_id))
  const card = lane?.cards.find((c) => c.application_id === job.application_id)
  if (!board || !lane || !card) return null
  const titles = new Map(board.lanes.map((l) => [l.id, l.title]))
  const moves = targets(card, lane.id, board.lanes.map((l) => l.id))
  return (
    <Bar title={`Sent ${ago(card.days)}`} text={moves.length > 0 ? 'Any news? Move it to its new stage.' : undefined}>
      {moves.length > 0 && (
        <Select
          value={lane.id}
          onValueChange={(to) => {
            // A ghosted application is in Closed already, so its rejection is recorded as news.
            if (to === 'rejected') onOutcome('rejected')
            else if (to !== lane.id) onMove(to as Lane)
          }}
        >
          <SelectTrigger size="sm" className="w-40 bg-background" aria-label="Stage">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {[lane.id, ...moves].map((id) => (
              <SelectItem key={id} value={id}>
                {titles.get(id)}
              </SelectItem>
            ))}
            {card.status === 'ghosted' && <SelectItem value="rejected">Rejected</SelectItem>}
          </SelectContent>
        </Select>
      )}
    </Bar>
  )
}
