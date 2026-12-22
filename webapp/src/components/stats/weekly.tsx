import { useState } from 'react'
import type { WeekCount } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatDate, statusText } from '@/lib/format'
import { BAR_FILL } from './shared'

type Measure = Exclude<keyof WeekCount, 'week'>

const MEASURES: { key: Measure; title: string }[] = [
  { key: 'found', title: 'Found' },
  { key: 'drafted', title: 'CV made' },
  { key: 'sent', title: '' }, // the word of the status, read when shown
  { key: 'answered', title: 'Answered' },
]

const titleOf = (m: (typeof MEASURES)[number]) => (m.key === 'sent' ? statusText('submitted') : m.title)

const W = 240
const H = 72
const BASE = 64 // the baseline every column grows from
const SLOT = W / 12
const COLUMN = 12

/** A column with a 4px rounded top and a square foot on the baseline. */
function column(x: number, height: number): string {
  const top = BASE - height
  const r = Math.min(4, height, COLUMN / 2)
  return `M${x},${BASE}V${top + r}Q${x},${top} ${x + r},${top}H${x + COLUMN - r}Q${x + COLUMN},${top} ${x + COLUMN},${top + r}V${BASE}Z`
}

function Chart({ title, measure, weeks }: { title: string; measure: Measure; weeks: WeekCount[] }) {
  const values = weeks.map((w) => w[measure])
  const max = Math.max(1, ...values)
  const total = values.reduce((a, b) => a + b, 0)
  const latest = values.at(-1) ?? 0
  return (
    <figure className="min-w-0 space-y-1">
      <figcaption className="flex items-baseline justify-between gap-2 text-sm">
        <span>{title}</span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {latest} this week · {total} in 12
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full overflow-visible" role="img" aria-label={`${title} per week: ${values.join(', ')}`}>
        <line x1={0} x2={W} y1={BASE + 0.5} y2={BASE + 0.5} className="stroke-border" />
        {weeks.map((week, i) => {
          const v = week[measure]
          const x = i * SLOT + (SLOT - COLUMN) / 2
          return (
            <g key={week.week}>
              <title>{`Week of ${formatDate(week.week)}: ${v}`}</title>
              <rect x={i * SLOT} y={0} width={SLOT} height={BASE} fill="transparent" />
              {v > 0 && <path d={column(x, Math.max(2, ((BASE - 4) * v) / max))} className={BAR_FILL} />}
            </g>
          )
        })}
      </svg>
      <div className="flex justify-between text-[11px] text-muted-foreground">
        <span>{formatDate(weeks[0]?.week ?? null)}</span>
        <span>this week</span>
      </div>
    </figure>
  )
}

/** Four small charts on their own scales, one per measure: never two measures on one axis. */
export function Weekly({ weeks }: { weeks: WeekCount[] }) {
  const [table, setTable] = useState(false)
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-6 @xl/stats:grid-cols-2 @5xl/stats:grid-cols-4">
        {MEASURES.map((m) => (
          <Chart key={m.key} title={titleOf(m)} measure={m.key} weeks={weeks} />
        ))}
      </div>
      <Button variant="ghost" size="sm" className="-ml-2" aria-expanded={table} onClick={() => setTable(!table)}>
        {table ? 'Hide the table' : 'Show as a table'}
      </Button>
      {table && (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Week of</TableHead>
              {MEASURES.map((m) => (
                <TableHead key={m.key} className="text-right">
                  {titleOf(m)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {weeks.map((week) => (
              <TableRow key={week.week}>
                <TableCell>{formatDate(week.week)}</TableCell>
                {MEASURES.map((m) => (
                  <TableCell key={m.key} className="text-right tabular-nums">
                    {week[m.key]}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}
