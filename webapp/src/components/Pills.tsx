import type { Overview, Status } from '../api/types'
import { label, NEEDS_YOU } from '../lib'

export function ScorePill({ score }: { score: number | null }) {
  if (score === null) return <span className="score-pill none">—</span>
  const tier = score >= 85 ? 'high' : score >= 75 ? 'mid' : 'low'
  return <span className={`score-pill ${tier}`}>{score}</span>
}

export function StatusBadge({ status }: { status: Status }) {
  return <span className={`status-badge status-${status}`}>{label(status)}</span>
}

interface Props {
  overview: Overview
  active: Status[]
  onPick: (status: Status) => void
}

export function StatusPills({ overview, active, onPick }: Props) {
  const counts = overview.by_status
  const calls = Object.entries(overview.calls_today)
  return (
    <div className="pills">
      {NEEDS_YOU.map((status) => (
        <button
          key={status}
          type="button"
          className={`pill pill-action${active.length === 1 && active[0] === status ? ' pill-active' : ''}`}
          onClick={() => onPick(status)}
        >
          <strong>{counts[status] ?? 0}</strong> {label(status)}
        </button>
      ))}
      <span className="pill-gap" />
      {(['submitted', 'interview', 'offer'] as Status[]).map((status) => (
        <span key={status} className="pill">
          <strong>{counts[status] ?? 0}</strong> {label(status)}
        </span>
      ))}
      <span className="pill-gap" />
      <span className={`pill${overview.limit_hit ? ' pill-warn' : ''}`} title="Model calls today against the daily caps">
        {calls.length === 0
          ? 'no model calls today'
          : calls.map(([stage, n]) => `${stage} ${n}/${overview.caps[stage] ?? '–'}`).join(' · ')}
        {overview.limit_hit && ' · subscription limit hit'}
      </span>
    </div>
  )
}
