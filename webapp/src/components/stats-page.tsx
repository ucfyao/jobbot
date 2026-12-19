import { useState } from 'react'
import { getStats } from '@/api/client'
import type { Rate, Status } from '@/api/types'
import { STATUSES } from '@/api/types'
import { StatusBadge } from '@/components/badges'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useRefreshable } from '@/hooks/useRefreshable'

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '–')

function RateCard({ title, rows }: { title: string; rows: Rate[] }) {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing sent yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead />
                <TableHead className="text-right">Sent</TableHead>
                <TableHead className="text-right">Answered</TableHead>
                <TableHead className="text-right">Interviews</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="capitalize">{row.key.replaceAll('_', ' ')}</TableCell>
                  <TableCell className="text-right tabular-nums">{row.sent}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.answered} <span className="text-muted-foreground">{pct(row.answered, row.sent)}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.interviews} <span className="text-muted-foreground">{pct(row.interviews, row.sent)}</span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

export function StatsPage() {
  const [days, setDays] = useState('all')
  const { data } = useRefreshable(() => getStats(days === 'all' ? null : Number(days)), [days])
  const t = data?.total
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Select value={days} onValueChange={setDays}>
          <SelectTrigger className="w-40" size="sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All time</SelectItem>
            <SelectItem value="7">Last 7 days</SelectItem>
            <SelectItem value="30">Last 30 days</SelectItem>
            <SelectItem value="90">Last 90 days</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[
          ['Sent', t?.sent, null],
          ['Answer rate', t ? pct(t.answered, t.sent) : undefined, t ? `${t.answered} answered` : null],
          ['Interview rate', t ? pct(t.interviews, t.sent) : undefined, t ? `${t.interviews} interviews` : null],
        ].map(([title, value, hint]) => (
          <Card key={String(title)} className="gap-2">
            <CardHeader>
              <CardDescription>{title}</CardDescription>
              <CardTitle className="text-3xl font-semibold tabular-nums">
                {value ?? <Skeleton className="h-9 w-16" />}
              </CardTitle>
            </CardHeader>
            {hint && <CardContent className="text-sm text-muted-foreground">{hint}</CardContent>}
          </Card>
        ))}
      </div>
      <Card className="gap-3">
        <CardHeader>
          <CardTitle className="text-sm">Funnel</CardTitle>
          <CardDescription>Where every application is now</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {data &&
            STATUSES.filter((s: Status) => data.funnel[s]).map((status) => (
              <div key={status} className="flex items-center gap-1.5 rounded-lg border px-2 py-1">
                <span className="font-semibold tabular-nums">{data.funnel[status]}</span>
                <StatusBadge status={status} />
              </div>
            ))}
        </CardContent>
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <RateCard title="By platform" rows={data?.by.platform ?? []} />
        <RateCard title="By ATS" rows={data?.by.ats ?? []} />
        <RateCard title="By score" rows={data?.by.score ?? []} />
      </div>
    </div>
  )
}
