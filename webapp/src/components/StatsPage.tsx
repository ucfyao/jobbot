import { useState } from 'react'
import { getStats } from '../api/client'
import type { Rate, Status } from '../api/types'
import { useRefreshable } from '../hooks/useRefreshable'
import { label, STATUS_ORDER } from '../lib'

const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : '–')

function Rates({ title, rows }: { title: string; rows: Rate[] }) {
  return (
    <section className="card">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <div className="muted">Nothing sent yet.</div>
      ) : (
        <table className="rates">
          <thead>
            <tr>
              <th />
              <th>sent</th>
              <th>answered</th>
              <th>interviews</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>{row.key}</td>
                <td>{row.sent}</td>
                <td>
                  {row.answered} <span className="muted">{pct(row.answered, row.sent)}</span>
                </td>
                <td>
                  {row.interviews} <span className="muted">{pct(row.interviews, row.sent)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

export function StatsPage() {
  const [days, setDays] = useState<number | null>(null)
  const { data } = useRefreshable(() => getStats(days), [days])
  if (!data) return null
  const funnel = STATUS_ORDER.filter((s) => data.funnel[s])
  return (
    <div className="stats">
      <div className="stats-head">
        <select value={days ?? ''} onChange={(e) => setDays(e.target.value ? Number(e.target.value) : null)}>
          <option value="">All time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </select>
      </div>
      <section className="card">
        <h3>Funnel</h3>
        <div className="funnel">
          {funnel.map((status: Status) => (
            <span key={status} className="pill">
              <strong>{data.funnel[status]}</strong> {label(status)}
            </span>
          ))}
        </div>
      </section>
      <Rates title="All sent" rows={[data.total]} />
      <div className="grid">
        <Rates title="By platform" rows={data.by.platform ?? []} />
        <Rates title="By ATS" rows={data.by.ats ?? []} />
        <Rates title="By score" rows={data.by.score ?? []} />
      </div>
    </div>
  )
}
