import { ArrowDownUpIcon, CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, Loader2Icon, StickyNoteIcon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import type { InterviewBoard, JobPage, JobSummary, ReviewDecision, Sort, Status } from '@/api/types'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { SkippedFold } from '@/components/skipped-fold'
import { Flash, LiveText, UnseenDot } from '@/components/run/live-mark'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useOpenRowInView } from '@/hooks/useOpenRowInView'
import { activeCount, type Filters, sortKey } from '@/lib/filters'
import { mustFix } from '@/lib/flags'
import { sentence, shortPay, shortPlace, since, statusText } from '@/lib/format'
import type { Handled } from '@/lib/handled'
import type { LiveRow } from '@/lib/live'
import { groupsOn, type Segment, segmentInfo } from '@/lib/segments'
import { CHOSEN_STEPS, waitsFor } from '@/lib/steps'
import { cn } from '@/lib/utils'

const SORTS: Record<Sort, string> = { progress: 'Furthest along', score: 'Best score', company: 'Company', discovered: 'Newest found', updated: 'Last updated' }
const sortsOf = (segment: Segment) => (Object.keys(SORTS) as Sort[]).filter((id) => id !== (segment === 'sent' ? 'discovered' : 'progress'))
// Nothing more to do with these: they step back, so what is still open stands out.
const OVER: Status[] = ['skipped', 'gated_out', 'rejected', 'ghosted']
const PAGE_SIZES = [25, 50, 100, 200]

interface Props {
  segment: Segment
  jobs: JobPage | null
  rows: JobSummary[] // its applications, with the handled ones in between
  handled: Handled[]
  count: number | null // how many the segment holds without the filters; null for All
  loading: boolean
  filters: Filters
  onFilters: (change: Partial<Filters>) => void
  selected: number[]
  onSelect: (ids: number[]) => void
  openId: number | null
  onOpen: (id: number) => void
  onReview: (ids: number[], decision: ReviewDecision) => void
  onRestore: (ids: number[]) => void // undo their skip
  onNews: (ids: number[], outcome: 'replied' | 'rejected') => void
  onRunStep: (stages: string[], ids: number[]) => void
  busy: boolean // something runs: no other run can start
  dryRun: boolean // what Apply does, as chosen in the Run dialog
  live: Map<number, LiveRow> // what the current or last run did, by application
  unseen: Set<number> // changed by it and not opened since
  skippedCount: number
  board: InterviewBoard | null // names the interview rounds
  refreshKey: number // changes when the lists are read again
}

/** A filter that is on, above the list where the filters share one menu (below 90rem). Clicking it takes it off. */
function FilterChip({ text, onRemove }: { text: string; onRemove: () => void }) {
  return (
    <Button variant="secondary" size="xs" className="max-w-full font-normal" aria-label={`Remove filter: ${text}`} onClick={onRemove}>
      <span className="truncate">{text}</span>
      <XIcon className="opacity-60" />
    </Button>
  )
}

/** Only what must be fixed before sending: a mark on every row would say nothing. */
function Flags({ flags }: { flags: string[] }) {
  if (flags.length === 0) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TriangleAlertIcon className="size-3.5 shrink-0 text-amber-500" aria-label={`${flags.length} to fix`} />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {flags.map((flag) => (
          <div key={flag}>{flag}</div>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

function NoteMark({ text }: { text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <StickyNoteIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="Has a note" />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <span className="line-clamp-4">{text}</span>
      </TooltipContent>
    </Tooltip>
  )
}

/** What the person should look at, beside the status: jobbot could not fill its form, or a send was not confirmed. */
function attentionOf(job: JobSummary): string | null {
  if (job.status === 'ready' && job.stuck && !job.filling) return 'Could not fill'
  if (job.status === 'submitted' && !job.confirmed) return 'No confirmation'
  return null
}

/** One that was just dealt with: still in its place, with where it went and the way back. */
function HandledRow({ item, row, open, onOpen }: { item: Handled; row: LiveRow | undefined; open: boolean; onOpen: () => void }) {
  const { job, said, undo } = item
  const dropped = said === statusText('skipped')
  const Icon = dropped ? XIcon : CheckIcon
  return (
    <li className={cn('relative flex animate-in items-center bg-emerald-500/10 duration-300 fade-in motion-reduce:animate-none', dropped && 'bg-muted/40', open && 'shadow-[inset_2px_0_0_var(--primary)]', open && dropped && 'bg-muted')}>
      <button
        type="button"
        aria-current={open}
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2.5 pr-2 pl-3 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full', dropped ? 'bg-foreground/10 text-foreground/70' : 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950')}>
          <Icon className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-foreground/80">
            {job.company} · {job.title}
          </span>
          <span className="flex items-center gap-1.5 text-xs">
            <span className="font-medium">{dropped || said === statusText('submitted') ? said : `Moved to ${said}`}</span>
            {row?.running && <LiveText row={row} />}
          </span>
        </span>
      </button>
      {undo && (
        <Button variant="ghost" size="sm" className="mr-2 pointer-coarse:h-11" aria-label={`Undo: ${job.company}, ${job.title}`} onClick={undo}>
          Undo
        </Button>
      )}
    </li>
  )
}

/** The left side of Applications: the filters that are on, then one short row per application. */
export function JobList({ segment, jobs, rows: shownRows, handled, count, loading, filters, onFilters, selected, onSelect, openId, onOpen, onReview, onRestore, onNews, onRunStep, busy, dryRun, live, unseen, skippedCount, refreshKey, board }: Props) {
  const listRef = useOpenRowInView(openId)
  const [confirmSkip, setConfirmSkip] = useState(false)
  const [confirmRejected, setConfirmRejected] = useState(false)
  const rows = jobs?.items ?? []
  const total = jobs?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / filters.pageSize))
  const all = segment === 'all' // only All has a Status filter: the other segments are a set of statuses
  const onSent = segment === 'sent'
  const sortBy = sortKey(segment)
  const status = all ? filters.status : []
  const active = activeCount(filters, segment)
  const filtered = active > 0 || filters.search !== ''
  // The tab counts the whole segment: say how many of those the filters leave.
  const ofAll = filtered && count !== null && count >= total ? count : null
  const shown = ofAll === null ? total : `${total} of ${ofAll}`
  const everyRow = rows.length > 0 && rows.every((job) => selected.includes(job.application_id))
  const someRows = !everyRow && rows.some((job) => selected.includes(job.application_id))
  const selecting = selected.length > 0
  const skippedHere = handled.filter((h) => h.said === statusText('skipped')).map((h) => h.job.application_id) // their rows are still above
  const chosen = rows.filter((job) => selected.includes(job.application_id))
  const canRun = segment === 'ready' || all // elsewhere what waits is the person
  // Only those the decision is possible for. One selected on another page is sent anyway: its status is not known here.
  const allowed = (decision: ReviewDecision) =>
    selected.filter((id) => {
      const job = rows.find((row) => row.application_id === id)
      return !job || job.decisions.includes(decision)
    })
  const skippable = allowed('skip')
  const approvable = allowed('ready')
  // Only those seen here: one on another page may not have been sent.
  const news = (to: Status) => chosen.filter((job) => job.moves.includes(to)).map((job) => job.application_id)
  const replied = news('replied')
  const rejected = news('rejected')
  const ready = allowed('draft') // those that can go back to Matched
  const skipped = chosen.filter((job) => job.status === 'skipped').map((job) => job.application_id)
  // With several selected, always how many it is for: it may be one of them.
  const countText = (ids: number[]) => (selected.length > 1 ? ` ${ids.length}` : '')
  const toggle = (id: number) => onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])

  return (
    <>
      {active > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pt-3 pb-1 min-[90rem]:hidden">
          {groupsOn(status).map((g) => (
            <FilterChip key={g.title} text={g.title} onRemove={() => onFilters({ status: status.filter((x) => !g.statuses.includes(x)) })} />
          ))}
          {filters.platform.map((p) => (
            <FilterChip key={p} text={sentence(p)} onRemove={() => onFilters({ platform: filters.platform.filter((x) => x !== p) })} />
          ))}
          {filters.minScore !== null && <FilterChip text={`Score ${filters.minScore} and up`} onRemove={() => onFilters({ minScore: null })} />}
        </div>
      )}

      <div className="flex h-10 shrink-0 items-center gap-3 border-b px-3 text-xs text-muted-foreground">
        <Checkbox
          aria-label="Select all"
          disabled={rows.length === 0}
          checked={everyRow || (someRows && 'indeterminate')}
          onCheckedChange={() => onSelect(everyRow ? [] : rows.map((job) => job.application_id))}
        />
        {selecting ? (
          <>
            <span className="mr-auto">{selected.length} selected</span>
            <Button variant="ghost" size="xs" className="-mr-2 font-normal" onClick={() => onSelect([])}>
              Clear selection
            </Button>
          </>
        ) : (
          <>
            <span className="mr-auto">{jobs ? `${shown} application${(ofAll ?? total) === 1 ? '' : 's'}` : ''}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                {/* Pulled right by its own padding, so the text ends in line with the Filter button. */}
                <Button variant="ghost" size="xs" className="-mr-2 font-normal" aria-label={`Sort: ${SORTS[filters[sortBy]]}`}>
                  {SORTS[filters[sortBy]]}
                  <ArrowDownUpIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuRadioGroup value={filters[sortBy]} onValueChange={(v) => onFilters({ [sortBy]: v as Sort })}>
                  {sortsOf(segment).map((id) => (
                    <DropdownMenuRadioItem key={id} value={id}>
                      {SORTS[id]}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      </div>

      {/* While new filters load, the old rows stay, faded. */}
      <div ref={listRef} className={cn('min-h-0 flex-1 overflow-y-auto transition-opacity', loading && jobs !== null && 'opacity-60')}>
        {jobs !== null && shownRows.length === 0 && (
          <div className="px-6 py-12 text-center text-sm text-muted-foreground">
            {filtered ? 'No applications match these filters.' : segmentInfo(segment).empty}
          </div>
        )}
        <ul className="divide-y">
          {jobs === null &&
            Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="flex items-center gap-3 p-3">
                <Skeleton className="h-6 w-9" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3.5 w-2/3" />
                </div>
              </li>
            ))}
          {shownRows.map((job) => {
            const id = job.application_id
            const row = live.get(id)
            const done = rows.includes(job) ? undefined : handled.find((h) => h.job.application_id === id)
            if (done) return <HandledRow key={id} item={done} row={row} open={openId === id} onOpen={() => onOpen(id)} />
            const over = OVER.includes(job.status)
            const found = since(job.discovered_at)
            const isSent = segmentInfo('sent').statuses.includes(job.status)
            const round = job.status === 'interview' ? board?.lanes.find((l) => l.id === job.round)?.title : undefined
            return (
              <li
                key={id}
                className={cn(
                  'relative flex items-center hover:bg-muted/50',
                  openId === id && 'bg-muted shadow-[inset_2px_0_0_var(--primary)] hover:bg-muted',
                )}
              >
                {row && <Flash row={row} />}
                <Checkbox
                  className="z-10 mt-3.5 ml-3 self-start not-data-checked:bg-background"
                  aria-label={`Select ${job.company}, ${job.title}`}
                  checked={selected.includes(id)}
                  onCheckedChange={() => toggle(id)}
                />
                <button
                  type="button"
                  aria-current={openId === id}
                  onClick={() => onOpen(id)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2.5 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span className={cn('flex w-9 shrink-0 justify-center self-start pt-0.5', over && 'grayscale')}>
                    {row?.busy ? <Loader2Icon className="size-4 animate-spin text-sky-500" /> : <ScoreBadge score={job.score} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className={cn('truncate', over ? 'text-foreground/70' : 'font-medium')}>{job.company}</span>
                      {!over && !isSent && <Flags flags={mustFix(job.risk_flags)} />}
                      {job.last_note && <NoteMark text={job.last_note} />}
                      {unseen.has(id) && !row?.running && <UnseenDot />}
                      {row?.running ? (
                        <LiveText row={row} />
                      ) : attentionOf(job) ? (
                        <span className="ml-auto shrink-0 rounded-md bg-amber-500/15 px-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">{attentionOf(job)}</span>
                      ) : (
                        <StatusBadge status={job.status} text={round} className="ml-auto" />
                      )}
                    </span>
                    <span className={cn('line-clamp-2', over && 'text-foreground/70')}>{job.title}</span>
                    <span className="flex gap-2 text-xs leading-5 text-foreground/70">
                      <span className="min-w-0 truncate">{[shortPlace(job.location), job.salary && shortPay(job.salary)].filter(Boolean).join(' · ')}</span>
                      {isSent && job.submitted_at ? (
                        <span className="ml-auto shrink-0" title="When you applied">
                          {since(job.submitted_at)}
                        </span>
                      ) : (
                        <span className={cn('ml-auto shrink-0', found === 'today' && 'font-medium text-foreground')} title="When jobbot found it">
                          {found === 'today' ? 'found today' : found}
                        </span>
                      )}
                    </span>
                    {segment === 'review' && job.reasons[0] && <span className="mt-0.5 line-clamp-2 text-xs text-foreground/70">{job.reasons[0]}</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
        {jobs !== null && rows.length === 0 && shownRows.length > 0 && !filtered && <p className="border-t px-6 py-8 text-center text-sm text-foreground/70">That was the last one here.</p>}
        {segment === 'review' && !filtered && skippedCount > skippedHere.length && <SkippedFold count={skippedCount - skippedHere.length} besides={skippedHere} refreshKey={refreshKey} openId={openId} onOpen={onOpen} onRestore={(id) => onRestore([id])} />}
      </div>

      {/* What to do with the selected ones, in words: under the list there is room for it. */}
      {selecting && (
        <div role="group" aria-label="Selected applications" className="flex shrink-0 flex-wrap items-center gap-1.5 border-t px-2 py-2">
          {/* Only what is possible for at least one of them. */}
          <div className="flex gap-1.5">
            {!onSent && skippable.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => (skippable.length > 1 ? setConfirmSkip(true) : onReview(skippable, 'skip'))}>
                Skip{countText(skippable)}
              </Button>
            )}
            {skipped.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => onRestore(skipped)}>
                Unskip{countText(skipped)}
              </Button>
            )}
          </div>
          <div className="ml-auto flex flex-wrap justify-end gap-1.5">
            {onSent && replied.length + rejected.length === 0 && <span className="px-1 text-xs text-foreground/70">These are over: nothing to record</span>}
            {replied.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => onNews(replied, 'replied')}>
                They replied{countText(replied)}
              </Button>
            )}
            {rejected.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => (rejected.length > 1 ? setConfirmRejected(true) : onNews(rejected, 'rejected'))}>
                Rejected{countText(rejected)}
              </Button>
            )}
            {segment === 'ready' ? (
              ready.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => onReview(ready, 'draft')}>
                  Back to Matched{countText(ready)}
                </Button>
              )
            ) : (
              !onSent &&
              approvable.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => onReview(approvable, 'ready')}>
                  Apply
                  {countText(approvable)}
                </Button>
              )
            )}
            {canRun && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" disabled={busy}>
                    Run step <ChevronDownIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  {CHOSEN_STEPS.map(({ title, stages }) => {
                    const ids = chosen.filter((job) => waitsFor(job, stages)).map((job) => job.application_id)
                    return (
                      <DropdownMenuItem key={title} disabled={ids.length === 0} onSelect={() => onRunStep(stages, ids)}>
                        {title}
                        {title === 'Apply' && dryRun && ' (dry run)'}
                        <span className="ml-auto text-xs text-muted-foreground">{ids.length ? `${ids.length} of ${chosen.length}` : 'none waits for it'}</span>
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      )}
      <AlertDialog open={confirmSkip} onOpenChange={setConfirmSkip}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Skip {skippable.length} applications?</AlertDialogTitle>
            <AlertDialogDescription>jobbot will not apply to them. Their CVs and letters are kept, and you can undo the skip later.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => onReview(skippable, 'skip')}>Skip {skippable.length}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmRejected} onOpenChange={setConfirmRejected}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mark {rejected.length} applications as rejected?</AlertDialogTitle>
            <AlertDialogDescription>They move to the end of the list. You can undo it right after.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => onNews(rejected, 'rejected')}>Mark {rejected.length} rejected</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {total > PAGE_SIZES[0] && (
        <div className="flex items-center gap-2 border-t px-3 py-2 text-sm text-muted-foreground">
          <Select value={String(filters.pageSize)} onValueChange={(v) => onFilters({ pageSize: Number(v) })}>
            <SelectTrigger size="sm" aria-label="Applications per page" className="mr-auto">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PAGE_SIZES.map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n} per page
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="tabular-nums">
            {filters.page} of {pages}
          </span>
          <Button variant="outline" size="icon-sm" disabled={filters.page <= 1} onClick={() => onFilters({ page: filters.page - 1 })} aria-label="Previous page">
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" size="icon-sm" disabled={filters.page >= pages} onClick={() => onFilters({ page: filters.page + 1 })} aria-label="Next page">
            <ChevronRightIcon />
          </Button>
        </div>
      )}
    </>
  )
}
