import { CheckCheckIcon, FileSearchIcon, HandIcon, SendIcon } from 'lucide-react'
import type * as React from 'react'
import type { Overview, Status } from '@/api/types'
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

interface Kpi {
  title: string
  statuses: Status[]
  hint: string
  icon: React.ReactNode
}

const KPIS: Kpi[] = [
  { title: 'To review', statuses: ['drafted'], hint: 'Tailored CVs to check', icon: <FileSearchIcon /> },
  { title: 'Ready to apply', statuses: ['ready'], hint: 'Approved, waiting for apply', icon: <CheckCheckIcon /> },
  { title: 'Needs you', statuses: ['needs_manual', 'blocked'], hint: 'Forms jobbot could not finish', icon: <HandIcon /> },
  {
    title: 'Sent',
    statuses: ['submitted', 'replied', 'interview', 'offer', 'rejected', 'ghosted'],
    hint: 'In front of employers',
    icon: <SendIcon />,
  },
]

interface Props {
  overview: Overview | null
  active: Status[]
  onPick: (statuses: Status[]) => void
}

export function KpiCards({ overview, active, onPick }: Props) {
  const count = (statuses: Status[]) => statuses.reduce((n, s) => n + (overview?.by_status[s] ?? 0), 0)
  const interviews = count(['interview', 'offer'])
  return (
    <div className="grid grid-cols-1 gap-4 *:data-[slot=card]:bg-gradient-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs sm:grid-cols-2 xl:grid-cols-4 dark:*:data-[slot=card]:bg-card">
      {KPIS.map((kpi) => {
        const selected = active.length === kpi.statuses.length && kpi.statuses.every((s) => active.includes(s))
        return (
          <Card
            key={kpi.title}
            role="button"
            tabIndex={0}
            onClick={() => onPick(kpi.statuses)}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onPick(kpi.statuses)}
            className={cn(
              'cursor-pointer gap-3 transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              selected && 'border-primary ring-1 ring-primary',
            )}
          >
            <CardHeader>
              <CardDescription>{kpi.title}</CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums">{overview ? count(kpi.statuses) : '–'}</CardTitle>
              <CardAction className="text-muted-foreground [&_svg]:size-5">{kpi.icon}</CardAction>
            </CardHeader>
            <CardFooter className="text-sm text-muted-foreground">
              {kpi.title === 'Sent' && interviews > 0 ? `${interviews} interviewing or offered` : kpi.hint}
            </CardFooter>
          </Card>
        )
      })}
    </div>
  )
}
