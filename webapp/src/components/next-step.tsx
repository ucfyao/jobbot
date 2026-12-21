import { CheckIcon, ChevronDownIcon, CopyIcon, DownloadIcon, EllipsisIcon, ExternalLinkIcon, Loader2Icon, Undo2Icon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cvUrl } from '@/api/client'
import type { InterviewBoard, JobDetail, Lane, Outcome, ReviewDecision, Status } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { coverHasGap, mayBeSent, whyHere } from '@/lib/flags'
import { formatDate } from '@/lib/format'
import { ago, ROUNDS, stepsOf } from '@/lib/sent'
import { segmentInfo } from '@/lib/segments'
import { cn } from '@/lib/utils'
import { hasLetter, isInterrupted, type Next, STUCK, type TabId } from '@/lib/workbench'

export interface NextStepActions {
  onReview: (decision: ReviewDecision) => void
  onRestore: () => void
  onApply: (dryRun: boolean) => void
  onWriteCover: () => void
  onOutcome: (outcome: Outcome) => void
  onMove: (lane: Lane, from: Lane) => void
}

interface Props extends NextStepActions {
  job: JobDetail
  board: InterviewBoard | null // the stage of a sent application, and where it may go
  next: Next | null
  tab: TabId // the open one: a button that leads to it would do nothing
  onTab: (tab: TabId) => void
  busy: boolean // a run is going: another cannot start
}

const TOUCH = 'max-lg:h-11 max-lg:flex-1' // in the bar at the bottom of a phone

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

/** What to do with the open application: one filled button, at most a few beside it, and the rest in the menu. */
export function NextStep(props: Props) {
  const { job } = props
  const menu = menuOf(props)
  const primary = menu.length > 0 || !segmentInfo('sent').statuses.includes(job.status) // news has none: its buttons keep their order
  const applyPage = !STUCK.includes(job.status) && job.apply_url && job.apply_url !== job.url ? job.apply_url : null
  return (
    <div role="group" aria-label="Next step" className={cn('flex flex-wrap items-center justify-end gap-2', primary && 'max-lg:flex-row-reverse')}>
      {(menu.length > 0 || applyPage) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="max-lg:size-11" aria-label="More actions">
              <EllipsisIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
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
      <Buttons {...props} />
    </div>
  )
}

/** What can be done but is not the next thing. Whether it can be done is the server's to say. */
function menuOf({ job, next, busy, onReview, onApply, onOutcome }: Props): { text: string; run: () => void; disabled?: boolean }[] {
  const can = (status: Status) => job.moves.includes(status)
  const skip = can('skipped') ? [{ text: 'Skip', run: () => onReview('skip') }] : []
  if (STUCK.includes(job.status)) return [...(can('ready') ? [{ text: mayBeSent(job) ? 'It was not sent: let jobbot try again' : 'Let jobbot try again', run: () => onReview('ready') }] : []), ...skip]
  if (job.status !== 'ready') return []
  const open = !job.closed
  return [
    ...(open && next?.do !== 'fill' ? [{ text: hasLetter(job) && !coverHasGap(job) ? 'Fill in the form as it is' : 'Fill in the form without the letter', disabled: busy, run: () => onApply(false) }] : []),
    ...(open ? [{ text: 'Try the form, never send', disabled: busy, run: () => onApply(true) }] : []),
    ...(can('submitted') ? [{ text: 'I applied myself', run: () => onOutcome('submitted') }] : []),
    ...(can('drafted') ? [{ text: 'Back to New', run: () => onReview('draft') }] : []),
    ...skip,
  ]
}

function Buttons({ job, board, next, tab, onTab, busy, onReview, onRestore, onApply, onWriteCover, onOutcome, onMove }: Props) {
  if (next?.do === 'wait')
    return (
      <Button disabled className={TOUCH}>
        <Loader2Icon className="animate-spin motion-reduce:animate-none" /> {next.text}
      </Button>
    )
  if (next?.do === 'again')
    return (
      <>
        <Button variant="outline" className={TOUCH} onClick={() => onOutcome('submitted')}>
          <CheckIcon /> It was sent
        </Button>
        <Button className={TOUCH} onClick={() => onReview('ready')}>
          {next.text}
        </Button>
      </>
    )
  if (next?.do === 'open')
    return next.tab === tab ? null : (
      <Button className={TOUCH} onClick={() => onTab(next.tab)}>
        {next.text}
      </Button>
    )
  if (next)
    return (
      <>
        <Button disabled={busy} className={cn(TOUCH, 'lg:order-last')} onClick={() => (next.do === 'write' ? onWriteCover() : onApply(false))}>
          {next.text}
        </Button>
        {(busy || next.hint) && <span className="text-xs text-muted-foreground max-lg:hidden">{busy ? 'After the current run' : next.hint}</span>}
      </>
    )

  switch (job.status) {
    case 'discovered':
    case 'scored':
    case 'drafted':
      return (
        <>
          {job.moves.includes('skipped') && (
            <Hint keys="S">
              <Button variant="outline" className={TOUCH} onClick={() => onReview('skip')}>
                <XIcon /> Skip
              </Button>
            </Hint>
          )}
          {job.moves.includes('ready') && (
            <Hint keys="R" text="Moves it to Applying. Nothing is sent yet.">
              <Button className={TOUCH} onClick={() => onReview('ready')}>
                <CheckIcon /> Apply
              </Button>
            </Hint>
          )}
        </>
      )

    case 'gated_out':
      return job.moves.includes('scored') ? (
        <Button variant="outline" className={TOUCH} onClick={() => onReview('rescue')}>
          Apply anyway
        </Button>
      ) : null

    case 'needs_manual':
    case 'blocked':
      if (mayBeSent(job))
        return (
          <Button className={TOUCH} onClick={() => onOutcome('submitted')}>
            <CheckIcon /> Yes, it was sent
          </Button>
        )
      return <ByHand {...{ job, onTab, onOutcome }} />

    case 'skipped':
      return job.undo && (
        <Button variant="outline" className={TOUCH} onClick={onRestore}>
          <Undo2Icon /> Undo skip
        </Button>
      )

    default:
      return <News {...{ job, board, onOutcome, onMove }} />
  }
}

/** Everything to apply on the site by hand, in the order it is needed. */
function ByHand({ job, onTab, onOutcome }: Pick<Props, 'job' | 'onTab' | 'onOutcome'>) {
  const letter = job.cover_text
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Cover letter copied')
    } catch {
      toast.error('The browser did not allow copying. Open the Cover letter tab and copy it there.')
    }
  }
  return (
    <>
      {job.has_cv && (
        <Button variant="outline" className={TOUCH} asChild>
          <a href={cvUrl(job.application_id)} download>
            <DownloadIcon /> CV
          </a>
        </Button>
      )}
      {letter &&
        (coverHasGap(job) ? (
          <Button variant="outline" className={TOUCH} onClick={() => onTab('letter')}>
            Fill the gap in the letter
          </Button>
        ) : (
          <Button variant="outline" className={TOUCH} aria-label="Copy the cover letter" onClick={() => copy(letter)}>
            <CopyIcon /> Letter
          </Button>
        ))}
      <Button variant="outline" className={TOUCH} onClick={() => onOutcome('submitted')}>
        <CheckIcon /> I applied
      </Button>
      <Button className={TOUCH} asChild>
        <a href={job.apply_url || job.url} target="_blank" rel="noreferrer">
          Open the form <ExternalLinkIcon />
        </a>
      </Button>
    </>
  )
}

function cardOf(job: JobDetail, board: InterviewBoard | null) {
  const lane = board?.lanes.find((l) => l.cards.some((c) => c.application_id === job.application_id))
  const card = lane?.cards.find((c) => c.application_id === job.application_id)
  if (!board || !lane || !card) return null
  return { lane, card, moves: card.moves }
}

/** The one thing to do with a sent application: say what they answered. */
function News({ job, board, onOutcome, onMove }: Pick<Props, 'job' | 'board' | 'onOutcome' | 'onMove'>) {
  const found = cardOf(job, board)
  if (!found) return null
  const { lane, moves } = found
  const rounds = moves.filter((id) => ROUNDS.includes(id))
  const titles = new Map(board?.lanes.map((l) => [l.id, l.title]))
  const move = (to: Lane) => onMove(to, lane.id)
  return (
    <>
      {moves.includes('replied') && (
        <Button variant="outline" className={TOUCH} onClick={() => move('replied')}>
          They replied
        </Button>
      )}
      {rounds.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className={TOUCH}>
              {ROUNDS.includes(lane.id) ? 'Other round' : 'Interview'} <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {rounds.map((id) => (
              <DropdownMenuItem key={id} onSelect={() => move(id)}>
                {titles.get(id)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {moves.includes('offer') && (
        <Button variant="outline" className={TOUCH} onClick={() => move('offer')}>
          Offer
        </Button>
      )}
      {job.moves.includes('rejected') && (
        <Button variant="outline" className={TOUCH} onClick={() => onOutcome('rejected')}>
          Rejected
        </Button>
      )}
    </>
  )
}

function standing(job: JobDetail, board: InterviewBoard | null): [string, string?] | null {
  if (isInterrupted(job)) return ['jobbot was stopped while it filled in this form.', 'If you had pressed Send, look for an email from them: it may have gone.']
  switch (job.status) {
    case 'discovered':
      return ['Nothing to do yet.', 'The next run reads and scores it.']
    case 'scored':
      return ['Nothing to do yet.', 'The next run drafts a CV for it.']
    case 'gated_out':
      return ['Not a match.', job.moves.includes('scored') ? 'Apply anyway makes a CV for it first. Nothing is sent.' : undefined]
    case 'ready':
      return job.closed ? ['The posting is closed.', 'It can no longer be sent.'] : null
    case 'needs_manual':
      return mayBeSent(job)
        ? ['This may have been sent already.', 'jobbot sent the form and saw no confirmation. Look for an email from them before you apply again.']
        : ['Your turn: apply on their site.', whyHere(job)]
    case 'blocked':
      return ['Your turn: jobbot could not fill in this form.', whyHere(job)]
    case 'skipped':
      return ['Skipped.', whyHere(job)]
    case 'drafted':
    case 'filling':
    case 'awaiting_submit':
      return null
    default: {
      const found = cardOf(job, board)
      if (!found) return null
      const { lane, card, moves } = found
      const now = card.status === 'ghosted' ? ' No reply since.' : card.status === 'rejected' ? ' Rejected.' : lane.id === 'applied' ? '' : ` Now: ${lane.title}.`
      return [`Applied ${ago(card.days)}.${now}`, moves.length ? 'Any news?' : undefined]
    }
  }
}

/** How far a sent application has come, from left to right. */
function Way({ job, board }: { job: JobDetail; board: InterviewBoard | null }) {
  const found = cardOf(job, board)
  if (!found) return null
  const steps = stepsOf(job.status, job.events, found.lane.title)
  return (
    <ol aria-label="How far it has come" className="flex min-w-0 flex-1 basis-96 max-lg:hidden">
      {steps.map((step, i) => (
        <li key={step.title} aria-current={step.state === 'now' ? 'step' : undefined} className={cn('min-w-0', i < steps.length - 1 && 'max-w-56 flex-1')}>
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className={cn(
                'size-2.5 shrink-0 rounded-full border-2',
                step.state === 'ahead' ? 'border-muted-foreground/40' : step.bad ? 'border-red-600 bg-red-600 dark:border-red-400 dark:bg-red-400' : 'border-emerald-600 bg-emerald-600 dark:border-emerald-400 dark:bg-emerald-400',
                step.state === 'now' && (step.bad ? 'ring-4 ring-red-500/20' : 'ring-4 ring-emerald-500/20'),
              )}
            />
            <span className={cn('shrink-0', step.state === 'now' ? 'font-semibold' : 'text-foreground/70')}>{step.title}</span>
            {i < steps.length - 1 && <span aria-hidden className={cn('mr-2 h-px min-w-3 flex-1', steps[i + 1].state === 'ahead' ? 'bg-border' : 'bg-emerald-600/60 dark:bg-emerald-400/60')} />}
          </div>
          <div className="pl-[1.125rem] text-xs whitespace-nowrap text-foreground/70">{i === 0 ? ago(found.card.days) : step.at && formatDate(step.at)}&nbsp;</div>
        </li>
      ))}
    </ol>
  )
}

/** Where the application stands, when that is news: why it is stuck or left out, or when it was sent. */
export function Standing({ job, board, children }: { job: JobDetail; board: InterviewBoard | null; children?: React.ReactNode }) {
  const said = standing(job, board)
  if (!said) return null
  const [title, text] = said
  const sent = segmentInfo('sent').statuses.includes(job.status)
  return (
    <section
      aria-label="Where it stands"
      className={cn('flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-3 text-sm lg:px-6', isInterrupted(job) || STUCK.includes(job.status) ? 'bg-amber-500/10' : 'bg-muted/60')}
    >
      {sent && <Way job={job} board={board} />}
      <p className={cn('max-h-32 max-w-3xl min-w-0 flex-1 basis-80 overflow-y-auto wrap-anywhere whitespace-pre-line', sent && 'lg:hidden')}>
        <span className="font-medium">{title}</span> {text && <span className="text-foreground/80">{text}</span>}
      </p>
      {children}
    </section>
  )
}
