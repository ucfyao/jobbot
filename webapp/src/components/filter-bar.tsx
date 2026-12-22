import { ChevronDownIcon, ListFilterIcon, SearchIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
import { activeCount, type Filters } from '@/lib/filters'
import { sentence } from '@/lib/format'
import { groupsOn, type Segment, statusGroups } from '@/lib/segments'
import { cn } from '@/lib/utils'

const PLATFORMS = ['linkedin', 'seek', 'indeed', 'glassdoor', 'greenhouse', 'lever', 'ashby', 'workday', 'company_site', 'email', 'manual']
const SCORES = [60, 75, 85]

interface Props {
  segment: Segment
  filters: Filters
  onFilters: (change: Partial<Filters>) => void
}

/** The values of a filter where several can be ticked. */
function ManyOptions({ options, value, onChange }: { options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return options.map((option) => (
    <DropdownMenuCheckboxItem
      key={option}
      checked={value.includes(option)}
      onSelect={(e) => e.preventDefault()}
      onCheckedChange={() => onChange(value.includes(option) ? value.filter((x) => x !== option) : [...value, option])}
    >
      {sentence(option)}
    </DropdownMenuCheckboxItem>
  ))
}

function ScoreOptions({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  return (
    <DropdownMenuRadioGroup value={value === null ? 'any' : String(value)} onValueChange={(v) => onChange(v === 'any' ? null : Number(v))}>
      <DropdownMenuRadioItem value="any">Any score</DropdownMenuRadioItem>
      {SCORES.map((n) => (
        <DropdownMenuRadioItem key={n} value={String(n)}>
          {n} and up
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  )
}

/**
 * Search and the filters, beside the segments: together they pick what the list shows.
 * Each filter has its own button where there is room (90rem), else they share one menu.
 */
export function FilterBar({ segment, filters, onFilters }: Props) {
  const all = segment === 'all'
  const active = activeCount(filters, segment)
  const clear = () => onFilters({ ...(all ? { status: [] } : {}), platform: [], minScore: null })
  const menus = [
    ...(all
      ? [
          {
            title: 'Status',
            on: groupsOn(filters.status).length || null,
            width: 'w-48',
            options: (
              <ManyOptions
                options={statusGroups().map((g) => g.title)}
                value={groupsOn(filters.status).map((g) => g.title)}
                onChange={(titles) => onFilters({ status: statusGroups().filter((g) => titles.includes(g.title)).flatMap((g) => g.statuses) })}
              />
            ),
          },
        ]
      : []),
    {
      title: 'Source',
      on: filters.platform.length || null,
      width: 'w-48',
      options: <ManyOptions options={PLATFORMS} value={filters.platform} onChange={(platform) => onFilters({ platform })} />,
    },
    {
      title: 'Score',
      on: filters.minScore === null ? null : `${filters.minScore}+`,
      width: 'w-36',
      options: <ScoreOptions value={filters.minScore} onChange={(minScore) => onFilters({ minScore })} />,
    },
  ]
  return (
    <div className="flex min-w-0 flex-1 gap-2 lg:flex-initial">
      <div className="relative min-w-0 flex-1 lg:w-64 lg:flex-initial">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="h-8 pl-8 pointer-coarse:h-11"
          aria-label="Search applications"
          placeholder="Search company, role or place"
          value={filters.search}
          onChange={(e) => onFilters({ search: e.target.value })}
        />
      </div>

      <div className="hidden shrink-0 gap-2 min-[90rem]:flex">
        {menus.map(({ title, on, width, options }) => (
          <DropdownMenu key={title}>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className={cn('font-normal pointer-coarse:h-11', on !== null && 'bg-muted font-medium')}>
                {title}
                {on !== null && <span className="tabular-nums">{on}</span>}
                <ChevronDownIcon className="text-muted-foreground" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className={width}>
              {options}
            </DropdownMenuContent>
          </DropdownMenu>
        ))}
        {active > 0 && (
          <Button variant="ghost" className="px-2 font-normal text-muted-foreground pointer-coarse:h-11" aria-label="Clear filters" onClick={clear}>
            Clear
          </Button>
        )}
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="pointer-coarse:size-11 min-[90rem]:hidden" aria-label={active ? `Filter, ${active} on` : 'Filter'} title="Filter">
            <ListFilterIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          {menus.map(({ title, width, options }) => (
            <DropdownMenuSub key={title}>
              <DropdownMenuSubTrigger>{title}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent className={width}>{options}</DropdownMenuSubContent>
            </DropdownMenuSub>
          ))}
          {active > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={clear}>Clear filters</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
