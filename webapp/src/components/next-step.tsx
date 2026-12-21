import { CheckIcon, EllipsisIcon, ExternalLinkIcon, SendIcon, Undo2Icon, XIcon } from 'lucide-react'
import type { InterviewBoard, JobDetail, Lane, Outcome, ReviewDecision } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { coverHasGap, whyHere } from '@/lib/flags'
import { ago, targets } from '@/lib/sent'
import { cn } from '@/lib/utils'
import { canApply, hasLetter, wasTried } from '@/lib/workbench'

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

interface MenuEntry {
  text: string
  run: () => void
  disabled?: boolean
}

/** The buttons of the open application: one filled button, the next thing to do, at most one beside it, and the rest in the menu. */
export function NextStep(props: Props) {
  const { job } = props
  const menu = menuOf(props)
  const applyPage = job.apply_url && job.apply_url !== job.url ? job.apply_url : null
  const buttons = <Buttons {...props} />
  return (
    <div role="group" aria-label="Next step" className="flex flex-wrap items-center gap-2 max-sm:flex-row-reverse">
      {(menu.length > 0 || applyPage) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label="More actions">
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {applyPage && (
              <DropdownMenuItem asChild>
                <a href={applyPage} target="_blank" rel="noreferrer">
                  Open the apply page <ExternalLinkIcon className="ml-auto" />
                </a>
              </DropdownMenuItem>
            )}
            {menu.map((entry) => (
              <DropdownMenuItem key={entry.text} disabled={entry.disabled} onSelect={entry.run}>
                {entry.text}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {buttons}
    </div>
  )
}

/** What can be done but is not the next thing. */
function menuOf({ job, busy, onReview, onApply, onOutcome }: Props): MenuEntry[] {
  const skip = { text: 'Skip', run: () => onReview('skip') }
  if (job.status === 'needs_manual' || job.status === 'blocked') return [...(job.has_cv ? [{ text: 'Let jobbot try again', run: () => onReview('ready') }] : []), skip]
  if (job.status !== 'ready') return []
  const letter = hasLetter(job) && !coverHasGap(job)
  return [
    ...(!job.closed && wasTried(job) ? [{ text: 'Dry run again', disabled: busy, run: () => onApply(true) }] : []),
    ...(!job.closed && !canApply(job) ? [{ text: letter ? 'Apply without a dry run' : 'Apply without the letter', disabled: busy, run: () => onApply(false) }] : []),
    { text: 'I sent it myself', run: () => onOutcome('submitted') },
    { text: 'Back to review', run: () => onReview('draft') },
    skip,
  ]
}

function Buttons({ job, board, busy, onReview, onRestore, onApply, onOutcome, onMove }: Props) {
  switch (job.status) {
    case 'discovered':
    case 'scored':
      return (
        <Button size="sm" variant="outline" onClick={() => onReview('skip')}>
          <XIcon /> Skip
        </Button>
      )

    case 'drafted':
      return (
        <>
          <Hint keys="S">
            <Button size="sm" variant="outline" onClick={() => onReview('skip')}>
              <XIcon /> Skip
            </Button>
          </Hint>
          <Hint keys="R" text="It gets a cover letter. Then you send it.">
            <Button size="sm" onClick={() => onReview('ready')}>
              <CheckIcon /> Ready to apply
            </Button>
          </Hint>
        </>
      )

    case 'ready': // what is left to do has its button in its own row
      if (!canApply(job)) return null
      return (
        <Button size="sm" disabled={busy} onClick={() => onApply(false)}>
          <SendIcon /> Apply
        </Button>
      )

    case 'needs_manual':
    case 'blocked':
      return (
        <>
          <Button size="sm" variant="outline" onClick={() => onOutcome('submitted')}>
            <CheckIcon /> I sent it
          </Button>
          <Button size="sm" asChild>
            <a href={job.apply_url || job.url} target="_blank" rel="noreferrer">
              Open the form <ExternalLinkIcon />
            </a>
          </Button>
        </>
      )

    case 'skipped':
      return (
        <Button size="sm" variant="outline" onClick={onRestore}>
          <Undo2Icon /> Undo skip
        </Button>
      )

    case 'gated_out':
    case 'filling':
    case 'awaiting_submit':
      return null

    default:
      return <StageSelect {...{ job, board, onOutcome, onMove }} />
  }
}

function cardOf(job: JobDetail, board: InterviewBoard | null) {
  const lane = board?.lanes.find((l) => l.cards.some((c) => c.application_id === job.application_id))
  const card = lane?.cards.find((c) => c.application_id === job.application_id)
  if (!board || !lane || !card) return null
  return { lane, card, moves: targets(card, lane.id, board.lanes.map((l) => l.id)) }
}

/** The one thing to do with a sent application: say where it stands now. */
function StageSelect({ job, board, onOutcome, onMove }: Pick<Props, 'job' | 'board' | 'onOutcome' | 'onMove'>) {
  const found = cardOf(job, board)
  if (!found || !found.moves.length) return null
  const { lane, card, moves } = found
  const titles = new Map(board?.lanes.map((l) => [l.id, l.title]))
  return (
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
  )
}

function standing(job: JobDetail, board: InterviewBoard | null): [string, string?] | null {
  switch (job.status) {
    case 'discovered':
      return ['Nothing to do yet', 'The next run reads and scores it.']
    case 'scored':
      return ['Nothing to do yet', 'The next run drafts a CV for it.']
    case 'gated_out':
      return ['jobbot left it out', 'It did not pass scoring, so no CV was drafted.']
    case 'drafted':
      return null
    case 'ready':
      return job.closed ? ['The posting is closed', 'It can no longer be sent.'] : null
    case 'filling':
    case 'awaiting_submit':
      return ['The form is being filled', 'Follow it in the run log below.']
    case 'needs_manual':
      return ['This one needs you', whyHere(job) || 'Apply on the site, then record it here.']
    case 'blocked':
      return ['jobbot could not get through the form', whyHere(job) || 'Apply on the site, then record it here.']
    case 'skipped':
      return whyHere(job) ? ['Skipped', whyHere(job)] : null
    default: {
      const found = cardOf(job, board)
      return found && [`Sent ${ago(found.card.days)}`, found.moves.length ? 'Any news? Move it to its new stage.' : undefined]
    }
  }
}

/** Where the application stands, when that is news: why it is stuck or left out, or when it was sent. */
export function Standing({ job, board }: { job: JobDetail; board: InterviewBoard | null }) {
  const said = standing(job, board)
  if (!said) return null
  const [title, text] = said
  const stuck = job.status === 'needs_manual' || job.status === 'blocked'
  return (
    <section className={cn('rounded-lg px-4 py-3 text-sm', stuck ? 'bg-amber-500/10' : 'bg-muted/60')}>
      <h3 className="font-medium">{title}</h3>
      {text && <p className="mt-0.5 max-w-3xl wrap-anywhere whitespace-pre-line text-foreground/80">{text}</p>}
    </section>
  )
}
