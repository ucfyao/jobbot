import { CheckIcon, ChevronDownIcon, CopyIcon, DownloadIcon, EllipsisIcon, ExternalLinkIcon, Loader2Icon, Undo2Icon, XIcon } from 'lucide-react'
import { toast } from 'sonner'
import { cvUrl } from '@/api/client'
import type { InterviewBoard, JobDetail, Lane, Outcome, ReviewDecision, Status } from '@/api/types'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Kbd } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { coverHasGap, plain, whyHere } from '@/lib/flags'
import { formatDate, statusText } from '@/lib/format'
import { ROUNDS, stepsOf } from '@/lib/sent'
import { STATES } from '@/lib/states'
import { segmentInfo } from '@/lib/segments'
import { cn } from '@/lib/utils'
import { hasLetter, type Next, type TabId } from '@/lib/workbench'

export interface NextStepActions {
  onReview: (decision: ReviewDecision) => void
  onRestore: () => void
  onApply: (dryRun: boolean) => void
  onWriteCover: () => void
  onOutcome: (outcome: Outcome) => void
  onMove: (lane: Lane, from: Lane) => void
  onConfirmSent: () => void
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
  const applyPage = !job.stuck && job.apply_url && job.apply_url !== job.url ? job.apply_url : null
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
  const may = (decision: ReviewDecision) => job.decisions.includes(decision)
  const skip = may('skip') ? [{ text: 'Skip', run: () => onReview('skip') }] : []
  if (may('not_sent')) return [{ text: 'It was not sent: back to Applying', run: () => onReview('not_sent') }]
  if (job.status !== 'ready') return []
  const open = !job.closed
  return [
    ...(open && job.stuck ? [{ text: 'Let jobbot try again', disabled: busy, run: () => onApply(false) }] : []),
    ...(open && !job.stuck && next?.do !== 'fill' ? [{ text: hasLetter(job) && !coverHasGap(job) ? 'Fill in the form as it is' : 'Fill in the form without the letter', disabled: busy, run: () => onApply(false) }] : []),
    ...(open ? [{ text: 'Try the form, never send', disabled: busy, run: () => onApply(true) }] : []),
    ...(can('submitted') ? [{ text: 'I applied myself', run: () => onOutcome('submitted') }] : []),
    ...(may('draft') ? [{ text: 'Back to Matched', run: () => onReview('draft') }] : []),
    ...skip,
  ]
}

function Buttons({ job, board, next, tab, onTab, busy, onReview, onRestore, onApply, onWriteCover, onOutcome, onMove, onConfirmSent }: Props) {
  if (next?.do === 'wait')
    return (
      <Button disabled className={TOUCH}>
        <Loader2Icon className="animate-spin motion-reduce:animate-none" /> {next.text}
      </Button>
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
          {job.decisions.includes('skip') && (
            <Hint keys="S">
              <Button variant="outline" className={TOUCH} onClick={() => onReview('skip')}>
                <XIcon /> Skip
              </Button>
            </Hint>
          )}
          {job.decisions.includes('ready') && (
            <Hint keys="R" text="Moves it to Applying. Nothing is sent yet.">
              <Button className={TOUCH} onClick={() => onReview('ready')}>
                <CheckIcon /> Apply
              </Button>
            </Hint>
          )}
        </>
      )

    case 'gated_out':
      return job.decisions.includes('rescue') ? (
        <Button variant="outline" className={TOUCH} onClick={() => onReview('rescue')}>
          Apply anyway
        </Button>
      ) : null

    case 'ready':
      return job.stuck && !job.closed ? <ByHand {...{ job, onTab, onOutcome }} /> : null

    case 'skipped':
      return job.undo && (
        <Button variant="outline" className={TOUCH} onClick={onRestore}>
          <Undo2Icon /> Undo skip
        </Button>
      )

    default:
      return (
        <>
          {!job.confirmed && (
            <Button variant="outline" className={TOUCH} onClick={onConfirmSent}>
              <CheckIcon /> It was sent
            </Button>
          )}
          <News {...{ job, board, onOutcome, onMove }} />
        </>
      )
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
      {job.moves.includes('submitted') && (
        <Button variant="outline" className={TOUCH} onClick={() => onOutcome('submitted')}>
          <CheckIcon /> I applied
        </Button>
      )}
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
              {ROUNDS.includes(lane.id) ? 'Other round' : statusText('interview')} <ChevronDownIcon />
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

/** What the bar of steps cannot say: why it is stuck, left out or not confirmed. */
function standing(job: JobDetail): [string, string?] | null {
  if (job.status === 'submitted' && !job.confirmed)
    return ['Sent, no confirmation seen.', 'jobbot pressed Send and the page did not confirm it. Look for an email from them: if it did not go, put it back to Applying from the menu.']
  switch (job.status) {
    case 'discovered':
      return ['Nothing to do yet.', 'The next run reads and scores it.']
    case 'scored':
      return ['Nothing to do yet.', 'The next run drafts a CV for it.']
    case 'gated_out':
      return ['Not a match.', job.decisions.includes('rescue') ? 'Apply anyway makes a CV for it first. Nothing is sent.' : undefined]
    case 'ready':
      if (job.closed) return ['The posting is closed.', 'It can no longer be sent.']
      return job.stuck && !job.filling ? ['jobbot could not fill in this form.', `${plain(job.stuck)} Apply on their site, or let jobbot try again from the menu.`] : null
    case 'skipped':
      return ['Skipped.', whyHere(job)]
    default:
      return null
  }
}

/** How far the application has come, on the same five steps for every one. */
function Way({ job }: { job: JobDetail }) {
  const round = job.round ? STATES.rounds[job.round] : undefined
  const steps = stepsOf(job.status, job.events, { round: job.status === 'interview' ? (round ?? STATES.rounds.interviews) : undefined, confirmed: job.confirmed })
  return (
    <ol aria-label="How far it has come" className="flex min-w-0 flex-1 basis-[32rem]">
      {steps.map((step, i) => {
        const under = [step.note, step.at && formatDate(step.at)].filter(Boolean).join(' · ')
        return (
          <li key={step.title} aria-current={step.state === 'now' ? 'step' : undefined} className={cn('min-w-0', i < steps.length - 1 && 'max-w-48 flex-1', step.state === 'now' && 'max-sm:flex-none')}>
            <div className="flex items-center gap-2">
              <span
                aria-hidden
                className={cn(
                  'size-2.5 shrink-0 rounded-full border-2',
                  step.state === 'ahead' ? 'border-muted-foreground/40' : step.bad ? 'border-red-600 bg-red-600 dark:border-red-400 dark:bg-red-400' : 'border-emerald-600 bg-emerald-600 dark:border-emerald-400 dark:bg-emerald-400',
                  step.state === 'now' && (step.bad ? 'ring-4 ring-red-500/20' : 'ring-4 ring-emerald-500/20'),
                )}
              />
              <span className={cn('shrink-0', step.state === 'now' ? 'font-semibold' : step.state === 'ahead' ? 'text-foreground/60 max-sm:sr-only' : 'text-foreground/70 max-sm:sr-only')}>{step.title}</span>
              {i < steps.length - 1 && <span aria-hidden className={cn('mr-2 h-px min-w-3 flex-1', steps[i + 1].state === 'ahead' ? 'bg-border' : 'bg-emerald-600/60 dark:bg-emerald-400/60')} />}
            </div>
            <div className={cn('pl-[1.125rem] text-xs whitespace-nowrap', step.bad ? 'text-red-700 dark:text-red-300' : 'text-foreground/70', step.state !== 'now' && 'max-sm:sr-only')}>{under}&nbsp;</div>
          </li>
        )
      })}
    </ol>
  )
}

/** It needs the person to look: jobbot could not fill its form, or a send was not confirmed. */
const attention = (job: JobDetail) => Boolean((job.status === 'ready' && job.stuck && !job.filling) || (job.status === 'submitted' && !job.confirmed))

/** Where the application stands: the steps, what they cannot say, and what to do. */
export function Standing({ job, children }: { job: JobDetail; children?: React.ReactNode }) {
  const said = standing(job)
  return (
    <section
      aria-label="Where it stands"
      className={cn('flex shrink-0 flex-wrap items-center gap-x-6 gap-y-3 border-b px-4 py-3 text-sm lg:px-6', attention(job) ? 'bg-amber-500/10' : 'bg-muted/60')}
    >
      <Way job={job} />
      {children && <div className="ml-auto">{children}</div>}
      {said && (
        <p className="max-h-32 w-full min-w-0 overflow-y-auto wrap-anywhere whitespace-pre-line">
          <span className="font-medium">{said[0]}</span> {said[1] && <span className="text-foreground/80">{said[1]}</span>}
        </p>
      )}
    </section>
  )
}
