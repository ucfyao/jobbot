import { ArrowDownUpIcon, CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, ListFilterIcon, Loader2Icon, SearchIcon, TriangleAlertIcon, Undo2Icon, XIcon } from 'lucide-react'
import type { JobPage, ReviewDecision, Sort, Status } from '@/api/types'
import { STATUSES } from '@/api/types'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { Flash, LiveText, UnseenDot } from '@/components/run/live-mark'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useOpenRowInView } from '@/hooks/useOpenRowInView'
import { mustFix } from '@/lib/flags'
import { sentence } from '@/lib/format'
import type { LiveRow } from '@/lib/live'
import { type Segment, segmentInfo } from '@/lib/segments'
import { CHOSEN_STEPS, waitsFor } from '@/lib/steps'
import { cn } from '@/lib/utils'

const PLATFORMS = ['linkedin', 'seek', 'indeed', 'glassdoor', 'greenhouse', 'lever', 'ashby', 'workday', 'company_site', 'email', 'manual']
const SORTS: Record<Sort, string> = { score: 'Best score', company: 'Company', discovered: 'Newest found', updated: 'Last updated' }
const SCORES = [60, 75, 85]
const PAGE_SIZES = [25, 50, 100, 200]

export interface Filters {
  status: Status[]
  platform: string[]
  minScore: number | null
  search: string
  sort: Sort
  page: number
  pageSize: number
}

interface Props {
  segment: Exclude<Segment, 'sent'> // Sent has its own list
  jobs: JobPage | null
  loading: boolean
  filters: Filters
  onFilters: (change: Partial<Filters>) => void
  selected: number[]
  onSelect: (ids: number[]) => void
  openId: number | null
  onOpen: (id: number) => void
  onReview: (ids: number[], decision: ReviewDecision) => void
  onRunStep: (stages: string[], ids: number[]) => void
  busy: boolean // something runs: no other run can start
  dryRun: boolean // what Apply does, as chosen in the Run dialog
  live: Map<number, LiveRow> // what the current or last run did, by application
  unseen: Set<number> // changed by it and not opened since
}

/** One filter in the Filter menu where several values can be ticked. */
function MultiFilter({ title, options, value, onChange }: { title: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{title}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-48">
        {options.map((option) => (
          <DropdownMenuCheckboxItem
            key={option}
            checked={value.includes(option)}
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={() => onChange(value.includes(option) ? value.filter((x) => x !== option) : [...value, option])}
          >
            {sentence(option)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

/** A filter that is on, under the search box. Clicking it takes it off. */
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

/** The left side of Applications: search and filters, then one short row per application. */
export function JobList({ segment, jobs, loading, filters, onFilters, selected, onSelect, openId, onOpen, onReview, onRunStep, busy, dryRun, live, unseen }: Props) {
  const listRef = useOpenRowInView(openId)
  const rows = jobs?.items ?? []
  const total = jobs?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / filters.pageSize))
  const all = segment === 'all' // only All has a Status filter: the other segments are a set of statuses
  const mixed = all || segment === 'needs' // the rows differ in status, so each shows its own
  const status = all ? filters.status : []
  const active = status.length + filters.platform.length + (filters.minScore === null ? 0 : 1)
  const filtered = active > 0 || filters.search !== ''
  const clear = { ...(all ? { status: [] } : {}), platform: [], minScore: null }
  const everyRow = rows.length > 0 && rows.every((job) => selected.includes(job.application_id))
  const someRows = !everyRow && rows.some((job) => selected.includes(job.application_id))
  const selecting = selected.length > 0
  const chosen = rows.filter((job) => selected.includes(job.application_id))
  const canRun = segment === 'ready' || all // elsewhere what waits is the person
  const toggle = (id: number) => onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])

  return (
    <>
      <div className="space-y-2 px-3 pt-3 pb-1">
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="h-8 pl-8"
              aria-label="Search applications"
              placeholder="Search company, role or place"
              value={filters.search}
              onChange={(e) => onFilters({ search: e.target.value })}
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={active ? `Filter, ${active} on` : 'Filter'} title="Filter">
                <ListFilterIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {all && <MultiFilter title="Status" options={STATUSES} value={filters.status} onChange={(v) => onFilters({ status: v as Status[] })} />}
              <MultiFilter title="Source" options={PLATFORMS} value={filters.platform} onChange={(platform) => onFilters({ platform })} />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>Score</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-36">
                  <DropdownMenuRadioGroup
                    value={filters.minScore === null ? 'any' : String(filters.minScore)}
                    onValueChange={(v) => onFilters({ minScore: v === 'any' ? null : Number(v) })}
                  >
                    <DropdownMenuRadioItem value="any">Any score</DropdownMenuRadioItem>
                    {SCORES.map((n) => (
                      <DropdownMenuRadioItem key={n} value={String(n)}>
                        {n} and up
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {active > 0 && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onFilters(clear)}>Clear filters</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {active > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {status.map((s) => (
              <FilterChip key={s} text={sentence(s)} onRemove={() => onFilters({ status: status.filter((x) => x !== s) })} />
            ))}
            {filters.platform.map((p) => (
              <FilterChip key={p} text={sentence(p)} onRemove={() => onFilters({ platform: filters.platform.filter((x) => x !== p) })} />
            ))}
            {filters.minScore !== null && <FilterChip text={`Score ${filters.minScore} and up`} onRemove={() => onFilters({ minScore: null })} />}
          </div>
        )}
      </div>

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
            <span className="mr-auto">{selected.length}
              <span className={cn(canRun && 'sr-only')}> selected</span>
            </span>
            {/* In Ready and All the bar also holds Run step: the other buttons are icons there, to fit. */}
            <Button size={canRun ? 'icon-sm' : 'sm'} variant="outline" aria-label="Skip" title="Skip" onClick={() => onReview(selected, 'skip')}>
              <XIcon /> {!canRun && 'Skip'}
            </Button>
            {segment === 'ready' ? (
              <Button size="icon-sm" variant="outline" aria-label="Back to review" title="Back to review" onClick={() => onReview(selected, 'draft')}>
                <Undo2Icon />
              </Button>
            ) : (
              <Button size="sm" variant={canRun ? 'outline' : 'default'} onClick={() => onReview(selected, 'ready')}>
                <CheckIcon /> {segment === 'needs' ? 'Try again' : 'Ready'}
              </Button>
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
          </>
        ) : (
          <>
            <span className="mr-auto">{jobs ? `${total} application${total === 1 ? '' : 's'}` : ''}</span>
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
                    <span className="block truncate text-muted-foreground">{job.title}</span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </div>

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
