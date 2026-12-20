import type { FunnelStep } from '@/api/types'
import { cn } from '@/lib/utils'
import { BAR, rate, SMALL } from './shared'

/** Found → offer as bars on one baseline, each with its count, its share of the step before, and why the
 * rest stopped there. */
export function Funnel({ steps }: { steps: FunnelStep[] }) {
  const top = steps[0]?.count ?? 0
  return (
    <ol className="space-y-3">
      {steps.map((step, i) => {
        const before = i > 0 ? steps[i - 1].count : null
        const share = before === null ? '' : rate(step.count, before)
        const width = top ? (100 * step.count) / top : 0
        return (
          <li key={step.key} className="grid grid-cols-[8rem_minmax(0,1fr)_3rem_3rem] items-center gap-x-3 gap-y-1 @3xl/stats:grid-cols-[9rem_minmax(0,1fr)_3rem_3rem_minmax(0,20rem)]">
            <span className="text-sm">{step.label}</span>
            <div className="h-5" title={`${step.label}: ${step.count}${share && share !== '–' ? `, ${share} of the step before` : ''}`}>
              <div className={cn('h-full rounded-r-[4px]', BAR)} style={{ width: `${width}%`, minWidth: step.count ? 2 : 0 }} />
            </div>
            <span className="text-right text-sm font-medium tabular-nums">{step.count}</span>
            <span className={cn('text-right text-xs tabular-nums text-muted-foreground', before !== null && before < SMALL && 'opacity-60')}>{share}</span>
            <ul className="col-span-full space-y-0.5 pl-[8.75rem] text-xs text-muted-foreground @3xl/stats:col-span-1 @3xl/stats:pl-0">
              {step.reasons.map((reason) => (
                <li key={reason.text} className="@3xl/stats:truncate" title={reason.text}>
                  <span className="tabular-nums text-foreground">{reason.count}</span> {reason.text}
                  {reason.waiting && <span className="italic"> · in progress</span>}
                </li>
              ))}
            </ul>
          </li>
        )
      })}
    </ol>
  )
}
