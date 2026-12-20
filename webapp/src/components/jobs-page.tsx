import { CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, SearchIcon, XIcon } from 'lucide-react'
import type { JobPage, Sort, Status } from '@/api/types'
import { STATUSES } from '@/api/types'
import { JobsTable } from '@/components/jobs-table'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { sentence } from '@/lib/format'
import { type Segment, segmentInfo } from '@/lib/segments'

const PLATFORMS = ['linkedin', 'seek', 'indeed', 'glassdoor', 'greenhouse', 'lever', 'ashby', 'workday', 'company_site', 'email', 'manual']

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
  segment: Exclude<Segment, 'sent'> // Sent has its own table
  jobs: JobPage | null
  loading: boolean
  filters: Filters
  onFilters: (change: Partial<Filters>) => void
  selected: number[]
  onSelect: (ids: number[]) => void
  openId: number | null
  onOpen: (id: number) => void
  onReview: (ids: number[], decision: 'ready' | 'skip') => void
  touched: Set<number>
  busyId: number | null
}

function MultiFilter({ title, options, value, onChange }: { title: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const text = value.length === 0 ? title : value.length <= 2 ? value.map(sentence).join(', ') : `${value.length} selected`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="max-w-56 justify-between">
          <span className="truncate">{text}</span>
          <ChevronDownIcon className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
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
        {value.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])}>Clear</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function JobsPage({ segment, jobs, loading, filters, onFilters, selected, onSelect, openId, onOpen, onReview, touched, busyId }: Props) {
  const total = jobs?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / filters.pageSize))
  const all = segment === 'all' // only All has a Status filter: the other segments are a set of statuses
  const filtered = (all && filters.status.length > 0) || filters.platform.length > 0 || filters.minScore !== null || filters.search !== ''
  return (
    <div className="@container/jobs space-y-4">

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full @2xl/jobs:w-72">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-8 pl-8"
            placeholder="Search company, role or place"
            value={filters.search}
            onChange={(e) => onFilters({ search: e.target.value })}
          />
        </div>
        {all && <MultiFilter title="Status" options={STATUSES} value={filters.status} onChange={(v) => onFilters({ status: v as Status[] })} />}
        <MultiFilter title="Source" options={PLATFORMS} value={filters.platform} onChange={(platform) => onFilters({ platform })} />
        <Select
          value={filters.minScore === null ? 'any' : String(filters.minScore)}
          onValueChange={(v) => onFilters({ minScore: v === 'any' ? null : Number(v) })}
        >
          <SelectTrigger size="sm" className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">Any score</SelectItem>
            <SelectItem value="60">60 and up</SelectItem>
            <SelectItem value="75">75 and up</SelectItem>
            <SelectItem value="85">85 and up</SelectItem>
          </SelectContent>
        </Select>
        {filtered && (
          <Button variant="ghost" size="sm" onClick={() => onFilters({ ...(all ? { status: [] } : {}), platform: [], minScore: null, search: '' })}>
            <XIcon /> Reset
          </Button>
        )}
        {selected.length > 0 && (
          <div className="flex items-center gap-2 rounded-lg border @2xl/jobs:ml-auto bg-muted/40 py-1 pr-1 pl-3 text-sm">
            <span className="text-muted-foreground">{selected.length} selected</span>
            <Button size="sm" onClick={() => onReview(selected, 'ready')}>
              <CheckIcon /> Ready
            </Button>
            <Button size="sm" variant="outline" onClick={() => onReview(selected, 'skip')}>
              <XIcon /> Skip
            </Button>
          </div>
        )}
      </div>

      <JobsTable
        jobs={jobs ? jobs.items : null}
        dim={loading && jobs !== null}
        sort={filters.sort}
        onSort={(sort) => onFilters({ sort })}
        selected={selected}
        onSelect={onSelect}
        openId={openId}
        onOpen={onOpen}
        touched={touched}
        busyId={busyId}
        empty={filtered ? 'No applications match these filters.' : segmentInfo(segment).empty}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{jobs ? `${total} application${total === 1 ? '' : 's'}` : ''}</span>
        <div className="flex items-center gap-2">
          <Select value={String(filters.pageSize)} onValueChange={(v) => onFilters({ pageSize: Number(v) })}>
            <SelectTrigger size="sm" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[25, 50, 100, 200].map((n) => (
                <SelectItem key={n} value={String(n)}>
                  {n} per page
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="tabular-nums">
            Page {filters.page} of {pages}
          </span>
          <Button variant="outline" size="icon-sm" disabled={filters.page <= 1} onClick={() => onFilters({ page: filters.page - 1 })} aria-label="Previous page">
            <ChevronLeftIcon />
          </Button>
          <Button variant="outline" size="icon-sm" disabled={filters.page >= pages} onClick={() => onFilters({ page: filters.page + 1 })} aria-label="Next page">
            <ChevronRightIcon />
          </Button>
        </div>
      </div>
    </div>
  )
}
