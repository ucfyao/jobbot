import type { RunEvent, TaskState } from '@/api/types'

/** What the run is doing with an application, or did last. */
export interface LiveRow {
  event: RunEvent
  busy: boolean // being worked on now
  running: boolean // the run is still going
}

const DOING: Record<string, string> = { read_postings: 'reading', score_jobs: 'scoring', tailor_cvs: 'tailoring CV', write_cover_letters: 'writing letter', apply_to_jobs: 'filling form' }
const DONE: Record<string, string> = { read_postings: 'read', score_jobs: 'scored', tailor_cvs: 'CV tailored', write_cover_letters: 'letter written', apply_to_jobs: 'form filled' }

/** The current or last run, by application. */
export function liveRows(task: TaskState | null): Map<number, LiveRow> {
  const rows = new Map<number, LiveRow>()
  if (!task) return rows
  for (const event of task.events) {
    if (event.application_id !== null && event.kind === 'item' && event.result !== 'busy')
      rows.set(event.application_id, { event, busy: false, running: task.running })
  }
  const now = task.running ? task.current : null
  if (now && now.application_id !== null) rows.set(now.application_id, { event: now, busy: true, running: true })
  return rows
}

export function liveText({ event, busy }: LiveRow): string {
  if (busy) return DOING[event.stage] ?? 'working'
  if (event.result === 'error') return 'failed'
  if (event.result === 'skip') return event.stage === 'score_jobs' ? 'not a match' : 'skipped'
  if (event.stage === 'apply_to_jobs') {
    if (event.text.startsWith('submitted')) return 'sent'
    if (event.result === 'warn') return 'check the log'
  }
  return DONE[event.stage] ?? 'updated'
}
