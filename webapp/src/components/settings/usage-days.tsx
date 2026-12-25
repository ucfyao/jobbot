import { useState } from 'react'
import type { Program, UsageView } from '@/api/types'
import { BAR, BAR_2 } from '@/components/stats/shared'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { compact, formatDate } from '@/lib/format'
import { PROGRAMS } from '@/lib/models'
import { cn } from '@/lib/utils'

type Measure = 'calls' | 'tokens'
const MEASURES: [Measure, string][] = [
  ['calls', 'Calls'],
  ['tokens', 'Tokens'],
]
const COLOR: Record<Program, string> = { claude: BAR, codex: BAR_2 }
const IDS = Object.keys(PROGRAMS) as Program[]

/** `day` is a date with no time, the person's own: read as one, not as midnight in Greenwich. */
const dayText = (day: string) => formatDate(`${day}T00:00:00`)

export function MeasurePick({ value, onChange }: { value: Measure; onChange: (value: Measure) => void }) {
  return (
    <div role="group" aria-label="Show" className="flex gap-0.5 rounded-lg bg-muted p-0.5">
      {MEASURES.map(([id, title]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cn('rounded-md px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11', value === id && 'bg-background font-medium text-foreground shadow-sm')}
        >
          {title}
        </button>
      ))}
    </div>
  )
}

export const useMeasure = () => useState<Measure>('calls')

/** A column for each of the last 14 days, split by program. The highest one carries its number. */
export function UsageDays({ days, measure }: { days: UsageView['days']; measure: Measure }) {
  const total = (day: UsageView['days'][number]) => IDS.reduce((n, id) => n + (day[measure][id] ?? 0), 0)
  const max = Math.max(...days.map(total), 1)
  const peak = days.findLastIndex((day) => total(day) === max)
  const shown = IDS.filter((id) => days.some((day) => day[measure][id]))
  return (
    <figure>
      <figcaption className="mb-3 flex gap-4 text-xs text-muted-foreground">
        {shown.map((id) => (
          <span key={id} className="flex items-center gap-1.5">
            <span className={cn('size-2 rounded-[2px]', COLOR[id])} /> {PROGRAMS[id]}
          </span>
        ))}
      </figcaption>
      <div aria-hidden>
        <div className="flex h-28 items-end border-b pt-5">
          {days.map((day, i) => (
            <Tooltip key={day.day}>
              <TooltipTrigger asChild>
                <div className="flex h-full flex-1 flex-col items-center justify-end gap-0.5 hover:bg-muted/60">
                  {i === peak && <span className="text-[11px] text-muted-foreground tabular-nums">{compact(max)}</span>}
                  {[...IDS].reverse().map((id, _, all) => {
                    const n = day[measure][id] ?? 0
                    const top = all.find((other) => day[measure][other]) === id
                    return n > 0 && <div key={id} className={cn('w-3/5 max-w-6 shrink-0', top && 'rounded-t-sm', COLOR[id])} style={{ height: `max(2px, ${(78 * n) / max}%)` }} />
                  })}
                </div>
              </TooltipTrigger>
              <TooltipContent className="tabular-nums">
                {dayText(day.day)}: {shown.map((id) => `${PROGRAMS[id]} ${compact(day[measure][id] ?? 0)}`).join(' · ')}
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
          <span>{dayText(days[0].day)}</span>
          <span>today</span>
        </div>
      </div>
      <table className="sr-only">
        <thead>
          <tr>
            <th>Day</th>
            {shown.map((id) => (
              <th key={id}>
                {PROGRAMS[id]} {measure}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <tr key={day.day}>
              <td>{dayText(day.day)}</td>
              {shown.map((id) => (
                <td key={id}>{day[measure][id] ?? 0}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  )
}
