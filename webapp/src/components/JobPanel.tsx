import { useState } from 'react'
import { coverUrl, cvUrl } from '../api/client'
import type { JobDetail, Outcome, Status } from '../api/types'
import { formatTime, label } from '../lib'
import { ScorePill, StatusBadge } from './Pills'

// News the person can record from each status (domain/state.py allows these moves).
const OUTCOMES: Partial<Record<Status, Outcome[]>> = {
  needs_manual: ['submitted'],
  submitted: ['replied', 'interview', 'rejected', 'offer'],
  ghosted: ['replied', 'interview', 'rejected'],
  replied: ['interview', 'rejected', 'offer'],
  interview: ['rejected', 'offer'],
}

interface Props {
  job: JobDetail
  onClose: () => void
  onReview: (decision: 'ready' | 'skip') => void
  onOutcome: (outcome: Outcome, note: string) => void
}

export function JobPanel({ job, onClose, onReview, onOutcome }: Props) {
  const [note, setNote] = useState('')
  const outcomes = OUTCOMES[job.status] ?? []
  return (
    <aside className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-company">{job.company}</div>
          <h2>{job.title}</h2>
          <div className="muted">
            {[job.location, job.salary, job.platform, job.ats !== 'unknown' ? job.ats : null]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      <div className="panel-row">
        <ScorePill score={job.score} />
        <StatusBadge status={job.status} />
        {job.ghost_risk && <span className="muted">ghost risk {job.ghost_risk}</span>}
        <a href={job.url} target="_blank" rel="noreferrer">
          posting ↗
        </a>
        {job.apply_url && job.apply_url !== job.url && (
          <a href={job.apply_url} target="_blank" rel="noreferrer">
            apply page ↗
          </a>
        )}
      </div>

      {job.status === 'drafted' && (
        <div className="panel-actions">
          <button type="button" className="primary" onClick={() => onReview('ready')}>
            Ready to apply
          </button>
          <button type="button" onClick={() => onReview('skip')}>
            Skip
          </button>
          <span className="muted">Ready ones get a cover letter.</span>
        </div>
      )}

      {outcomes.length > 0 && (
        <div className="panel-actions">
          <input
            className="note"
            placeholder="Note (optional)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          {outcomes.map((outcome) => (
            <button
              key={outcome}
              type="button"
              onClick={() => {
                onOutcome(outcome, note)
                setNote('')
              }}
            >
              {outcome === 'submitted' ? 'I sent it' : outcome}
            </button>
          ))}
        </div>
      )}

      {job.risk_flags.length > 0 && (
        <section className="flags">
          <h3>Check before sending</h3>
          <ul>
            {job.risk_flags.map((flag) => (
              <li key={flag}>{flag}</li>
            ))}
          </ul>
        </section>
      )}

      {(job.has_cv || job.has_cover) && (
        <section>
          <h3>Documents</h3>
          <div className="panel-row">
            {job.has_cv && (
              <a href={cvUrl(job.application_id)} target="_blank" rel="noreferrer">
                Tailored CV (PDF)
              </a>
            )}
            {job.has_cover && (
              <a href={coverUrl(job.application_id)} target="_blank" rel="noreferrer">
                Cover letter (PDF)
              </a>
            )}
            {job.master && <span className="muted">from master {job.master}</span>}
          </div>
        </section>
      )}

      {job.reasons.length > 0 && (
        <section>
          <h3>Why this score</h3>
          <ul>
            {job.reasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </section>
      )}

      {job.cover_text && (
        <section>
          <h3>Cover letter</h3>
          <div className="prose">{job.cover_text}</div>
        </section>
      )}

      <section>
        <h3>History</h3>
        <ol className="events">
          {job.events.map((event) => (
            <li key={event.id}>
              <span className="muted">{formatTime(event.created_at)}</span> {label(event.to_status)}
              <span className="muted"> · {event.actor}</span>
              {event.note && <div className="event-note">{event.note}</div>}
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h3>Description</h3>
        <div className="prose">{job.description || 'No description yet (enrich fetches it).'}</div>
      </section>
    </aside>
  )
}
