import { ArrowDownIcon, TriangleAlertIcon } from 'lucide-react'
import type { JobSummary, Sort } from '@/api/types'
import { ScoreBadge, StatusBadge } from '@/components/badges'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatDate, sentence } from '@/lib/format'
import { cn } from '@/lib/utils'

interface Props {
  jobs: JobSummary[]
  sort: Sort
  onSort: (sort: Sort) => void
  selected: number[]
  onSelect: (ids: number[]) => void
  openId: number | null
  onOpen: (id: number) => void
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

export function JobsTable({ jobs, sort, onSort, selected, onSelect, openId, onOpen }: Props) {
  const all = jobs.length > 0 && jobs.every((job) => selected.includes(job.application_id))
  const some = !all && jobs.some((job) => selected.includes(job.application_id))
  const toggle = (id: number) => onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])

  return (
    <div className="overflow-hidden rounded-lg border">
      <Table className="table-fixed">
        <TableHeader className="bg-muted/50">
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-10">
              <div className="flex items-center justify-center">
                <Checkbox
                  aria-label="Select all"
                  checked={all || (some && 'indeterminate')}
                  onCheckedChange={() => onSelect(all ? [] : jobs.map((job) => job.application_id))}
                />
              </div>
            </TableHead>
            <SortHead id="score" sort={sort} onSort={onSort} className="w-20">Score</SortHead>
            <SortHead id="company" sort={sort} onSort={onSort}>Company and role</SortHead>
            <TableHead className="hidden w-52 lg:table-cell">Location</TableHead>
            <TableHead className="w-32">Source</TableHead>
            <TableHead className="w-36">Status</TableHead>
            <SortHead id="discovered" sort={sort} onSort={onSort} className="hidden w-24 md:table-cell">Found</SortHead>
            <SortHead id="updated" sort={sort} onSort={onSort} className="w-24">Updated</SortHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {jobs.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={8} className="h-32 text-center text-muted-foreground">
                No applications match these filters.
              </TableCell>
            </TableRow>
          ) : (
            jobs.map((job) => (
              <TableRow
                key={job.application_id}
                data-state={selected.includes(job.application_id) ? 'selected' : undefined}
                className={cn('cursor-pointer', openId === job.application_id && 'bg-muted/60')}
                onClick={() => onOpen(job.application_id)}
              >
                <TableCell onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center justify-center">
                    <Checkbox
                      aria-label={`Select ${job.company}`}
                      checked={selected.includes(job.application_id)}
                      onCheckedChange={() => toggle(job.application_id)}
                    />
                  </div>
                </TableCell>
                <TableCell>
                  <ScoreBadge score={job.score} />
                </TableCell>
                <TableCell>
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium">{job.company}</div>
                      <div className="truncate text-sm text-muted-foreground">{job.title}</div>
                    </div>
                    {job.risk_flags.length > 0 && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <TriangleAlertIcon className="size-4 shrink-0 text-amber-500" aria-label="Risk flags" />
                        </TooltipTrigger>
                        <TooltipContent className="max-w-xs">
                          {job.risk_flags.map((flag) => (
                            <div key={flag}>{flag}</div>
                          ))}
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </TableCell>
                <TableCell className="hidden truncate text-muted-foreground lg:table-cell">{job.location || '—'}</TableCell>
                <TableCell className="text-muted-foreground">
                  <div className="truncate">{sentence(job.platform)}</div>
                  {job.ats !== 'unknown' && job.ats !== job.platform && (
                    <div className="truncate text-xs">{sentence(job.ats)}</div>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <StatusBadge status={job.status} />
                    {job.closed && <span className="text-xs text-destructive">closed</span>}
                  </div>
                </TableCell>
                <TableCell className="hidden text-muted-foreground tabular-nums md:table-cell">{formatDate(job.discovered_at)}</TableCell>
                <TableCell className="text-muted-foreground tabular-nums">{formatDate(job.updated_at)}</TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  )
}
