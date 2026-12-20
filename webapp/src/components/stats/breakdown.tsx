import type { BreakdownRow, Dimension } from '@/api/types'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { sentence } from '@/lib/format'
import { cn } from '@/lib/utils'
import { rate, SMALL } from './shared'

export const DIMENSIONS: { id: Dimension; title: string }[] = [
  { id: 'source', title: 'Source' },
  { id: 'ats', title: 'ATS' },
  { id: 'score', title: 'Score band' },
  { id: 'master', title: 'Master CV' },
  { id: 'location', title: 'Location' },
  { id: 'work_mode', title: 'Work mode' },
  { id: 'query', title: 'Search' },
]

// Sources and ATS are stored as ids ("company_site"); the other dimensions are shown as written.
const ID_LIKE: Dimension[] = ['source', 'ats', 'work_mode']

interface Props {
  dimension: Dimension
  onDimension: (dimension: Dimension) => void
  rows: BreakdownRow[]
}

/** The funnel's counts split by one dimension at a time. */
export function Breakdown({ dimension, onDimension, rows }: Props) {
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Split by" className="flex flex-wrap gap-1.5">
        {DIMENSIONS.map((d) => (
          <button
            key={d.id}
            type="button"
            aria-pressed={dimension === d.id}
            onClick={() => onDimension(d.id)}
            className={cn(
              'cursor-pointer rounded-full border px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              dimension === d.id && 'border-foreground/30 bg-muted font-medium text-foreground',
            )}
          >
            {d.title}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No jobs found in this range.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead />
              <TableHead className="text-right">Found</TableHead>
              <TableHead className="text-right">Passed the gate</TableHead>
              <TableHead className="text-right">Sent</TableHead>
              <TableHead className="text-right">Answered</TableHead>
              <TableHead className="text-right">Interview</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.key} className={cn(row.found < SMALL && 'text-muted-foreground')}>
                <TableCell className="max-w-64 truncate" title={row.key}>
                  {ID_LIKE.includes(dimension) && !row.key.startsWith('(') ? sentence(row.key) : row.key}
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.found}</TableCell>
                <TableCell className="text-right tabular-nums">{rate(row.passed, row.found)}</TableCell>
                <TableCell className="text-right tabular-nums">{row.sent}</TableCell>
                <TableCell className="text-right tabular-nums">{rate(row.answered, row.sent)}</TableCell>
                <TableCell className="text-right tabular-nums">{rate(row.interviews, row.sent)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
