import type { JobSummary, Sort } from '../api/types'
import { formatDate } from '../lib'
import { ScorePill, StatusBadge } from './Pills'

interface Props {
  jobs: JobSummary[]
  sort: Sort
  onSort: (sort: Sort) => void
  selected: number[]
  onSelect: (ids: number[]) => void
  openId: number | null
  onOpen: (id: number) => void
}

const SORTABLE: { key: Sort; label: string }[] = [
  { key: 'score', label: 'Score' },
  { key: 'company', label: 'Company / role' },
  { key: 'discovered', label: 'Found' },
  { key: 'updated', label: 'Updated' },
]

export function JobsTable({ jobs, sort, onSort, selected, onSelect, openId, onOpen }: Props) {
  if (jobs.length === 0) return <div className="empty-state">No applications match these filters.</div>
  const all = jobs.every((job) => selected.includes(job.application_id))
  const toggle = (id: number) =>
    onSelect(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])
  const header = (key: Sort) => {
    const col = SORTABLE.find((c) => c.key === key)!
    return (
      <th className="sortable" onClick={() => onSort(key)}>
        {col.label}
        {sort === key ? ' ↓' : ''}
      </th>
    )
  }
  return (
    <div className="table-wrap">
      <table className="jobs-table">
        <thead>
          <tr>
            <th className="check-cell">
              <input
                type="checkbox"
                aria-label="Select all"
                checked={all}
                onChange={() => onSelect(all ? [] : jobs.map((job) => job.application_id))}
              />
            </th>
            {header('score')}
            {header('company')}
            <th>Location</th>
            <th>Source</th>
            <th>Status</th>
            {header('discovered')}
            {header('updated')}
          </tr>
        </thead>
        <tbody>
          {jobs.map((job) => (
            <tr
              key={job.application_id}
              className={job.application_id === openId ? 'row-open' : undefined}
              onClick={() => onOpen(job.application_id)}
            >
              <td className="check-cell" onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  aria-label={`Select ${job.company}`}
                  checked={selected.includes(job.application_id)}
                  onChange={() => toggle(job.application_id)}
                />
              </td>
              <td>
                <ScorePill score={job.score} />
              </td>
              <td className="role-cell">
                <span className="company">{job.company}</span>
                <span className="title">{job.title}</span>
                {job.risk_flags.length > 0 && (
                  <span className="flag" title={job.risk_flags.join('\n')}>
                    ! {job.risk_flags.length}
                  </span>
                )}
              </td>
              <td className="muted">{job.location || '—'}</td>
              <td className="muted">
                {job.platform}
                {job.ats !== 'unknown' && job.ats !== job.platform ? ` · ${job.ats}` : ''}
              </td>
              <td>
                <StatusBadge status={job.status} />
                {job.closed && <span className="closed">closed</span>}
              </td>
              <td className="muted date-cell">{formatDate(job.discovered_at)}</td>
              <td className="muted date-cell">{formatDate(job.updated_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
