import { ArrowDownIcon, Loader2Icon, TriangleAlertIcon } from 'lucide-react'
import type { JobSummary, Sort } from '@/api/types'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { Checkbox } from '@/components/ui/checkbox'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatDate, sentence } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Props {
  jobs: JobSummary[] | null // null: still loading for the first time
  dim: boolean // new filters are loading: the old rows stay, faded
  sort: Sort
  onSort: (sort: Sort) => void
  selected: number[]
  onSelect: (ids: number[]) => void
  openId: number | null
  onOpen: (id: number) => void
  touched: Set<number> // applications the current or last run worked on
  busyId: number | null // the application the run is working on now
  empty: string // what to say when there are no rows
}

function SortHead({ id, sort, onSort, children, className }: { id: Sort; sort: Sort; onSort: (s: Sort) => void; children: string; className?: string }) {
  return (
    <TableHead className={className}>
      <button
        type="button"
        onClick={() => onSort(id)}
        className={cn('inline-flex cursor-pointer items-center gap-1 hover:text-foreground', sort === id && 'text-foreground')}
      >
        {children}
        {sort === id && <ArrowDownIcon className="size-3.5" />}
      </button>
    </TableHead>
  )
}

function Flags({ flags }: { flags: string[] }) {
  if (flags.length === 0) return null
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <TriangleAlertIcon className="size-4 shrink-0 text-amber-500" aria-label={`${flags.length} risk flags`} />
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {flags.map((flag) => (
          <div key={flag}>{flag}</div>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

function Empty({ text }: { text: string }) {
  return <div className="flex h-32 items-center justify-center px-4 text-center text-sm text-muted-foreground">{text}</div>
}

// Columns drop out as the list's own width shrinks (the detail sheet may take room),
// and below 42rem the table becomes a list of cards.
export function JobsTable({ jobs, dim, sort, onSort, selected, onSelect, openId, onOpen, touched, busyId, empty }: Props) {
  const rows = jobs ?? []
  const all = rows.length > 0 && rows.every((job) => selected.includes(job.application_id))
  const some = !all && rows.some((job) => selected.includes(job.application_id))
  const toggle = (id: number) => onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  const pick = (id: number) => (
    <Checkbox aria-label="Select" checked={selected.includes(id)} onCheckedChange={() => toggle(id)} onClick={(e) => e.stopPropagation()} />
  )

  return (
    <div className={cn('overflow-hidden rounded-lg border transition-opacity', dim && 'opacity-60')}>
      {/* Cards, for a narrow list */}
      <ul className="divide-y @2xl/jobs:hidden">
        {jobs === null &&
          Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="flex items-center gap-3 p-3">
              <Skeleton className="h-6 w-9" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-4 w-1/3" />
                <Skeleton className="h-3.5 w-2/3" />
              </div>
            </li>
          ))}
        {jobs !== null && rows.length === 0 && (
          <li>
            <Empty text={empty} />
          </li>
        )}
        {rows.map((job) => (
          <li
            key={job.application_id}
            className={cn('flex cursor-pointer items-center gap-3 p-3 hover:bg-muted/50', openId === job.application_id && 'bg-muted')}
            onClick={() => onOpen(job.application_id)}
          >
            {pick(job.application_id)}
            {busyId === job.application_id ? <Loader2Icon className="size-4 animate-spin text-sky-500" /> : <ScoreBadge score={job.score} />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-medium">{job.company}</span>
                <Flags flags={job.risk_flags} />
              </div>
              <div className="truncate text-sm text-muted-foreground">{job.title}</div>
            </div>
            <StatusBadge status={job.status} />
          </li>
        ))}
      </ul>

      {/* Table, when there is room */}
      <Table className="hidden table-fixed @2xl/jobs:table">
        <TableHeader className="bg-muted/50">
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10">
              <div className="flex items-center justify-center">
                <Checkbox
                  aria-label="Select all"
                  checked={all || (some && 'indeterminate')}
                  onCheckedChange={() => onSelect(all ? [] : rows.map((job) => job.application_id))}
                />
              </div>
            </TableHead>
            <SortHead id="score" sort={sort} onSort={onSort} className="w-20">Score</SortHead>
            <SortHead id="company" sort={sort} onSort={onSort}>Company and role</SortHead>
            <TableHead className="hidden w-52 @5xl/jobs:table-cell">Location</TableHead>
            <TableHead className="hidden w-32 @3xl/jobs:table-cell">Source</TableHead>
            <TableHead className="w-36">Status</TableHead>
            <SortHead id="discovered" sort={sort} onSort={onSort} className="hidden w-24 @4xl/jobs:table-cell">Found</SortHead>
            <SortHead id="updated" sort={sort} onSort={onSort} className="w-24">Updated</SortHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs === null &&
            Array.from({ length: 6 }, (_, i) => (
              <TableRow key={i} className="hover:bg-transparent">
                <TableCell colSpan={8}>
                  <div className="flex items-center gap-4 py-1">
                    <Skeleton className="size-4" />
                    <Skeleton className="h-6 w-9" />
                    <div className="flex-1 space-y-1.5">
                      <Skeleton className="h-4 w-48" />
                      <Skeleton className="h-3.5 w-72" />
                    </div>
                    <Skeleton className="h-5 w-16" />
                  </div>
                </TableCell>
              </TableRow>
            ))}
          {jobs !== null && rows.length === 0 && (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={8}>
                <Empty text={empty} />
              </TableCell>
            </TableRow>
          )}
          {rows.map((job) => (
            <TableRow
              key={job.application_id}
              data-state={selected.includes(job.application_id) ? 'selected' : undefined}
              className={cn('cursor-pointer', touched.has(job.application_id) && openId !== job.application_id && 'bg-emerald-500/5', openId === job.application_id && 'bg-muted hover:bg-muted')}
              onClick={() => onOpen(job.application_id)}
            >
              <TableCell>
                <div className="flex items-center justify-center">{pick(job.application_id)}</div>
              </TableCell>
              <TableCell>
                {busyId === job.application_id ? <Loader2Icon className="size-4 animate-spin text-sky-500" /> : <ScoreBadge score={job.score} />}
              </TableCell>
              <TableCell>
                <div className="flex min-w-0 items-center gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 truncate font-medium">
                      {job.company}
                      {touched.has(job.application_id) && <span className="rounded-full bg-emerald-500/10 px-1.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">this run</span>}
                    </div>
                    <div className="truncate text-sm text-muted-foreground">{job.title}</div>
                  </div>
                  <Flags flags={job.risk_flags} />
                </div>
              </TableCell>
              <TableCell className="hidden truncate text-muted-foreground @5xl/jobs:table-cell">{job.location || '—'}</TableCell>
              <TableCell className="hidden text-muted-foreground @3xl/jobs:table-cell">
                <div className="truncate">{sentence(job.platform)}</div>
                {job.ats !== 'unknown' && job.ats !== job.platform && <div className="truncate text-xs">{sentence(job.ats)}</div>}
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-1">
                  <StatusBadge status={job.status} />
                  {job.closed && <span className="text-xs text-destructive">closed</span>}
                </div>
              </TableCell>
              <TableCell className="hidden text-muted-foreground tabular-nums @4xl/jobs:table-cell">{formatDate(job.discovered_at)}</TableCell>
              <TableCell className="text-muted-foreground tabular-nums">{formatDate(job.updated_at)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
