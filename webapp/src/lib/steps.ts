import type { JobSummary, Overview } from '@/api/types'

/** A step of the Run dialog goes by the stage it is there for. */
export type StepId = 'find_jobs' | 'score_jobs' | 'write_cvs' | 'apply_to_jobs' | 'check_replies'

/** "write_cvs" as the person reads it: "Write CVs". Stages and model calls are named by this one rule (domain/stages.py title). */
export function titleOf(name: string): string {
  const text = name
    .split('_')
    .map((word) => (word === 'cv' ? 'CV' : word === 'cvs' ? 'CVs' : word))
    .join(' ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export interface Step {
  id: StepId
  stages: string[] // the pipeline stages asked for; the server adds what they need (pipeline/runner.py complete)
  calls: string[] // the model calls made in it, by their names in settings.yaml; the main one first
}

/** What a run can do, in the order it does it. */
export const STEPS: Step[] = [
  { id: 'find_jobs', stages: ['find_jobs', 'read_postings'], calls: ['read_postings', 'read_career_pages'] },
  { id: 'score_jobs', stages: ['score_jobs'], calls: ['score_jobs'] },
  { id: 'write_cvs', stages: ['write_cvs'], calls: ['write_cvs', 'check_cvs', 'write_cover_letters'] },
  { id: 'apply_to_jobs', stages: ['apply_to_jobs'], calls: ['fill_in_forms', 'answer_questions'] },
  { id: 'check_replies', stages: ['check_replies'], calls: ['read_replies'] },
]

/** What the Run dialog remembers in this browser. The daily run has steps of its own. */
export interface RunChoice {
  steps: StepId[]
  dryRun: boolean
}
export const DEFAULT_CHOICE: RunChoice = { steps: ['find_jobs', 'score_jobs', 'write_cvs', 'check_replies'], dryRun: false }

/** The stored choice, without steps there no longer are. */
export function choiceOf(stored: Partial<RunChoice>): RunChoice {
  const choice = { ...DEFAULT_CHOICE, ...stored }
  return { ...choice, steps: STEPS.map((step) => step.id).filter((id) => choice.steps.includes(id)) }
}

const WAITS: Partial<Record<StepId, [stages: string[], text: string]>> = {
  score_jobs: [['read_postings', 'score_jobs'], 'to score'],
  write_cvs: [['write_cvs'], 'to write'],
  apply_to_jobs: [['apply_to_jobs'], 'ready'],
}

/** What waits for a step: how many, and in words ("3 to score"). */
export function waiting(id: StepId, overview: Overview | null) {
  const waits = WAITS[id]
  const count = waits ? waits[0].reduce((n, stage) => n + (overview?.waiting[stage] ?? 0), 0) : 0
  return { count, text: waits ? `${count} ${waits[1]}` : '' }
}

/** Steps that can run on chosen applications. Score reads the posting first when that is still to do. */
export const CHOSEN_STEPS: { title: string; stages: string[] }[] = [
  { title: titleOf('score_jobs'), stages: ['read_postings', 'score_jobs'] },
  ...['write_cvs', 'write_cover_letters', 'apply_to_jobs'].map((stage) => ({ title: titleOf(stage), stages: [stage] })),
]

export const waitsFor = (job: JobSummary, stages: string[]) => job.waiting_for.some((stage) => stages.includes(stage))
