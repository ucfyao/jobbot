import { ArrowDownUpIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, Loader2Icon, TriangleAlertIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import type { JobPage, ReviewDecision, Sort, Status } from '@/api/types'
import { ScoreBadge, StatusBadge } from '@/components/badges'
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
import { activeCount, type Filters } from '@/lib/filters'
import { mustFix } from '@/lib/flags'
import { sentence } from '@/lib/format'
import type { LiveRow } from '@/lib/live'
import { type Segment, segmentInfo } from '@/lib/segments'
import { CHOSEN_STEPS, waitsFor } from '@/lib/steps'
import { cn } from '@/lib/utils'

const SORTS: Record<Sort, string> = { score: 'Best score', company: 'Company', discovered: 'Newest found', updated: 'Last updated' }
// The server's rules for a person's decisions.
const SKIPPABLE: Status[] = ['discovered', 'scored', 'drafted', 'ready', 'needs_manual', 'blocked']
const APPROVABLE: Status[] = ['drafted', 'needs_manual', 'blocked']
const PAGE_SIZES = [25, 50, 100, 200]

interface Props {
  segment: Exclude<Segment, 'sent'> // Sent has its own list
  jobs: JobPage | null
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
  onRunStep: (stages: string[], ids: number[]) => void
  busy: boolean // something runs: no other run can start
  dryRun: boolean // what Apply does, as chosen in the Run dialog
  live: Map<number, LiveRow> // what the current or last run did, by application
  unseen: Set<number> // changed by it and not opened since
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

/** The left side of Applications: the filters that are on, then one short row per application. */
export function JobList({ segment, jobs, count, loading, filters, onFilters, selected, onSelect, openId, onOpen, onReview, onRestore, onRunStep, busy, dryRun, live, unseen }: Props) {
  const listRef = useOpenRowInView(openId)
  const [confirmSkip, setConfirmSkip] = useState(false)
  const rows = jobs?.items ?? []
  const total = jobs?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / filters.pageSize))
  const all = segment === 'all' // only All has a Status filter: the other segments are a set of statuses
  const mixed = all || segment === 'needs' // the rows differ in status, so each shows its own
  const status = all ? filters.status : []
  const active = activeCount(filters, segment)
  const filtered = active > 0 || filters.search !== ''
  // The tab counts the whole segment: say how many of those the filters leave.
  const ofAll = filtered && count !== null && count >= total ? count : null
  const shown = ofAll === null ? total : `${total} of ${ofAll}`
  const everyRow = rows.length > 0 && rows.every((job) => selected.includes(job.application_id))
  const someRows = !everyRow && rows.some((job) => selected.includes(job.application_id))
  const selecting = selected.length > 0
  const chosen = rows.filter((job) => selected.includes(job.application_id))
  const canRun = segment === 'ready' || all // elsewhere what waits is the person
  // Only those the decision is possible for. One selected on another page is sent anyway: its status is not known here.
  const allowed = (statuses: Status[]) =>
    selected.filter((id) => {
      const job = rows.find((row) => row.application_id === id)
      return !job || statuses.includes(job.status)
    })
  const skippable = allowed(SKIPPABLE)
  const approvable = allowed(APPROVABLE)
  const skipped = chosen.filter((job) => job.status === 'skipped').map((job) => job.application_id)
  const countText = (ids: number[]) => (ids.length > 1 ? ` ${ids.length}` : '')
  const toggle = (id: number) => onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])

  return (
    <>
      {active > 0 && (
        <div className="flex flex-wrap gap-1.5 px-3 pt-3 pb-1 min-[90rem]:hidden">
          {status.map((s) => (
            <FilterChip key={s} text={sentence(s)} onRemove={() => onFilters({ status: status.filter((x) => x !== s) })} />
          ))}
          {filters.platform.map((p) => (
            <FilterChip key={p} text={sentence(p)} onRemove={() => onFilters({ platform: filters.platform.filter((x) => x !== p) })} />
          ))}
          {filters.minScore !== null && <FilterChip text={`Score ${filters.minScore} and up`} onRemove={() => onFilters({ minScore: null })} />}
        </div>
      )}

      <div className="flex h-10 shrink-0 items-center gap-3 border-b px-3 text-xs text-muted-foreground">
        <span className="flex w-9 justify-center pointer-coarse:w-4">
          <Checkbox
            aria-label="Select all"
            disabled={rows.length === 0}
            checked={everyRow || (someRows && 'indeterminate')}
            onCheckedChange={() => onSelect(everyRow ? [] : rows.map((job) => job.application_id))}
          />
        </span>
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
                <Button variant="ghost" size="xs" className="-mr-2 font-normal" aria-label={`Sort: ${SORTS[filters.sort]}`}>
                  {SORTS[filters.sort]}
                  <ArrowDownUpIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuRadioGroup value={filters.sort} onValueChange={(v) => onFilters({ sort: v as Sort })}>
                  {Object.entries(SORTS).map(([id, title]) => (
                    <DropdownMenuRadioItem key={id} value={id}>
                      {title}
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
        {jobs !== null && rows.length === 0 && (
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
          {rows.map((job) => {
            const id = job.application_id
            const row = live.get(id)
            return (
              <li
                key={id}
                className={cn(
                  'group relative flex items-center hover:bg-muted/50',
                  openId === id && 'bg-muted shadow-[inset_2px_0_0_var(--primary)] hover:bg-muted',
                )}
              >
                {row && <Flash row={row} />}
                {/* The checkbox takes the score's place on hover, on focus and while selecting. Touch screens show both. */}
                <div
                  className={cn(
                    'absolute inset-y-0 left-3 z-10 flex w-9 items-center justify-center focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:static pointer-coarse:ml-3 pointer-coarse:w-4 pointer-coarse:opacity-100',
                    !selecting && 'opacity-0',
                  )}
                >
                  <Checkbox
                    className="not-data-checked:bg-background"
                    aria-label={`Select ${job.company}, ${job.title}`}
                    checked={selected.includes(id)}
                    onCheckedChange={() => toggle(id)}
                  />
                </div>
                <button
                  type="button"
                  aria-current={openId === id}
                  onClick={() => onOpen(id)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 px-3 py-2.5 text-left text-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span
                    className={cn(
                      'flex w-9 shrink-0 justify-center group-hover:opacity-0 group-has-[[role=checkbox]:focus]:opacity-0 pointer-coarse:opacity-100!',
                      selecting && 'opacity-0',
                    )}
                  >
                    {row?.busy ? <Loader2Icon className="size-4 animate-spin text-sky-500" /> : <ScoreBadge score={job.score} />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-medium">{job.company}</span>
                      <Flags flags={mustFix(job.risk_flags)} />
                      {unseen.has(id) && !row?.running && <UnseenDot />}
                      {row?.running ? <LiveText row={row} /> : mixed && <StatusBadge status={job.status} className="ml-auto" />}
                    </span>
                    <span className="line-clamp-2 text-muted-foreground">{job.title}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

      {/* What to do with the selected ones, in words: under the list there is room for it. */}
      {selecting && (
        <div role="group" aria-label="Selected applications" className="flex shrink-0 flex-wrap items-center gap-1.5 border-t px-2 py-2">
          {/* Only what is possible for at least one of them. */}
          <div className="flex gap-1.5">
            {skippable.length > 0 && (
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
          <div className="ml-auto flex gap-1.5">
            {segment === 'ready' ? (
              <Button size="sm" variant="outline" onClick={() => onReview(selected, 'draft')}>
                Back to review
              </Button>
            ) : (
              approvable.length > 0 && (
                <Button size="sm" variant={canRun ? 'outline' : 'default'} onClick={() => onReview(approvable, 'ready')}>
                  {segment === 'needs' ? 'Try again' : 'Ready'}
                  {countText(approvable)}
                </Button>
              )
            )}
            {canRun && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" disabled={busy}>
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
