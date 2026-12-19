import { useState } from 'react'
import { answer, screenshotUrl, startApply, startRun } from '../api/client'
import type { Answer, Decision, TaskState } from '../api/types'
import { formatTime } from '../lib'

const STAGES = ['discover', 'enrich', 'score', 'draft', 'cover', 'track']
const DEFAULT_STAGES = ['discover', 'enrich', 'score', 'draft', 'track']

interface Props {
  task: TaskState | null
  onChange: () => void
  onError: (message: string) => void
}

export function TaskPanel({ task, onChange, onError }: Props) {
  const [stages, setStages] = useState<string[]>(DEFAULT_STAGES)
  const [live, setLive] = useState(false)
  const [limit, setLimit] = useState(5)
  const busy = task?.running ?? false

  async function act(action: () => Promise<unknown>) {
    try {
      await action()
      onError('')
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e))
    }
    onChange()
  }

  return (
    <div className="task-panel">
      <div className="task-controls">
        <fieldset disabled={busy}>
          <legend>Run stages</legend>
          {STAGES.map((stage) => (
            <label key={stage} className="check">
              <input
                type="checkbox"
                checked={stages.includes(stage)}
                onChange={() =>
                  setStages((s) => (s.includes(stage) ? s.filter((x) => x !== stage) : [...s, stage]))
                }
              />
              {stage}
            </label>
          ))}
          <button type="button" disabled={stages.length === 0} onClick={() => act(() => startRun(stages))}>
            Run
          </button>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>Apply to ready ones</legend>
          <label className="check">
            <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
            send after I confirm
          </label>
          <label className="check">
            at most
            <input
              type="number"
              min={1}
              max={50}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value) || 1)}
            />
          </label>
          <button type="button" className={live ? 'primary' : undefined} onClick={() => act(() => startApply(!live, limit))}>
            {live ? 'Apply' : 'Dry run'}
          </button>
        </fieldset>
      </div>

      {task && (
        <div className="task-state">
          <div className="task-title">
            <strong>{task.label}</strong>
            <span className="muted">
              {task.running ? ' · running' : ` · finished ${task.finished_at ? formatTime(task.finished_at) : ''}`}
            </span>
          </div>
          {task.decisions.map((decision) => (
            <DecisionCard key={decision.id} decision={decision} onAnswer={(value) => act(() => answer(decision.id, value))} />
          ))}
          {task.error && <div className="error-banner">{task.error}</div>}
          {task.lines.length > 0 && <pre className="task-log">{task.lines.join('\n')}</pre>}
        </div>
      )}
    </div>
  )
}

function DecisionCard({ decision, onAnswer }: { decision: Decision; onAnswer: (value: Answer) => void }) {
  if (decision.kind === 'manual') {
    return (
      <div className="decision">
        <div>
          <strong>Needs your answer:</strong> {decision.question}
        </div>
        <div className="muted">Fill it in the browser window jobbot opened, then continue.</div>
        <div className="decision-actions">
          <button type="button" className="primary" onClick={() => onAnswer('continue')}>
            Continue
          </button>
          <button type="button" onClick={() => onAnswer('later')}>
            Later
          </button>
          <button type="button" onClick={() => onAnswer('skip')}>
            Skip this job
          </button>
        </div>
      </div>
    )
  }
  const fields = Object.entries(decision.fields)
  return (
    <div className="decision decision-send">
      <div>
        <strong>Send this application?</strong> {decision.summary}
      </div>
      {fields.length > 0 && (
        <table className="fields">
          <tbody>
            {fields.map(([question, value]) => (
              <tr key={question}>
                <td>{question}</td>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {decision.has_screenshot && (
        <a href={screenshotUrl(decision.id)} target="_blank" rel="noreferrer">
          <img className="shot" src={screenshotUrl(decision.id)} alt="The filled form" />
        </a>
      )}
      <div className="decision-actions">
        <button type="button" className="primary" onClick={() => onAnswer('send')}>
          Send
        </button>
        <button type="button" onClick={() => onAnswer('decline')}>
          Don't send
        </button>
      </div>
    </div>
  )
}
