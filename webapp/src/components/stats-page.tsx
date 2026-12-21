import { useState } from 'react'
import { getStats } from '@/api/client'
import type { Dimension } from '@/api/types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useRefreshable } from '@/hooks/useRefreshable'
import { Breakdown, DIMENSIONS } from './stats/breakdown'
import { Funnel } from './stats/funnel'
import { SMALL } from './stats/shared'
import { Weekly } from './stats/weekly'

const RANGES = [
  { value: '7', title: 'Last 7 days' },
  { value: '30', title: 'Last 30 days' },
  { value: '90', title: 'Last 90 days' },
  { value: 'all', title: 'All time' },
]

export function StatsPage() {
  const [days, setDays] = useLocalStorageState('jobbot-stats-range', 'all')
  const [stored, setDimension] = useState<Dimension>('source')
  const range = RANGES.some((r) => r.value === days) ? days : 'all'
  const dimension = DIMENSIONS.some((d) => d.id === stored) ? stored : 'source'
  const { data } = useRefreshable(() => getStats(range === 'all' ? null : Number(range)), [range])

  return (
    <div className="@container/stats space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-sm text-muted-foreground">
          Jobs found in the range, followed through every later step. A rate over fewer than {SMALL} applications shows as –.
        </p>
        <Select value={range} onValueChange={setDays}>
          <SelectTrigger className="w-40" size="sm" aria-label="Jobs found in">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RANGES.map((r) => (
              <SelectItem key={r.value} value={r.value}>
                {r.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle>Funnel</CardTitle>
          <CardDescription>Each share is of the step before. Beside it, why the rest stopped there.</CardDescription>
        </CardHeader>
        <CardContent>{data ? <Funnel steps={data.funnel} /> : <Skeleton className="h-64" />}</CardContent>
      </Card>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle>Last 12 weeks</CardTitle>
          <CardDescription>Counted in the week each one happened, whatever the range above.</CardDescription>
        </CardHeader>
        <CardContent>{data ? <Weekly weeks={data.weekly} /> : <Skeleton className="h-28" />}</CardContent>
      </Card>

      <Card className="gap-4">
        <CardHeader>
          <CardTitle>Breakdown</CardTitle>
          <CardDescription>The funnel split by one thing at a time, most jobs first.</CardDescription>
        </CardHeader>
        <CardContent>
          {data ? <Breakdown dimension={dimension} onDimension={setDimension} rows={data.by[dimension] ?? []} /> : <Skeleton className="h-48" />}
        </CardContent>
      </Card>
    </div>
  )
}
