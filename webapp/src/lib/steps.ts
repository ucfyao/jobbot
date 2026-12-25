import type { JobSummary, Overview } from '@/api/types'

export type StepId = 'find' | 'score' | 'draft' | 'apply' | 'track'

export interface Step {
  id: StepId
  title: string
  stages: string[] // the pipeline stages asked for; the server adds what they need (pipeline/runner.py complete)
}

/** What jobbot does, in order. */
export const STEPS: Step[] = [
  { id: 'find', title: 'Find jobs', stages: ['discover', 'enrich'] },
  { id: 'score', title: 'Score', stages: ['score'] },
  { id: 'draft', title: 'Tailor CV', stages: ['draft'] },
  { id: 'apply', title: 'Apply', stages: ['apply'] },
  { id: 'track', title: 'Check replies', stages: ['track'] },
]

/** The steps to tick in the Run dialog. Replies are checked by the daily run, or with a button of their own. */
export const RUN_STEPS = STEPS.filter((step) => step.id !== 'track')

/** What the Run dialog remembers in this browser. The daily run has steps of its own. */
export interface RunChoice {
  steps: StepId[]
  dryRun: boolean
}
export const DEFAULT_CHOICE: RunChoice = { steps: ['find', 'score', 'draft'], dryRun: false }

/** The stored choice, without steps there no longer are. */
export function choiceOf(stored: Partial<RunChoice>): RunChoice {
  const choice = { ...DEFAULT_CHOICE, ...stored }
  return { ...choice, steps: RUN_STEPS.map((step) => step.id).filter((id) => choice.steps.includes(id)) }
}

const WAITS: Partial<Record<StepId, [stages: string[], text: string]>> = {
  score: [['enrich', 'score'], 'to score'],
  draft: [['draft'], 'to write'],
  apply: [['apply'], 'ready'],
}

/** What waits for a step: how many, and in words ("3 to score"). */
export function waiting(id: StepId, overview: Overview | null) {
  const waits = WAITS[id]
  const count = waits ? waits[0].reduce((n, stage) => n + (overview?.waiting[stage] ?? 0), 0) : 0
  return { count, text: waits ? `${count} ${waits[1]}` : '' }
}

/** Steps that can run on chosen applications. Score reads the posting first when that is still to do. */
export const CHOSEN_STEPS: { title: string; stages: string[] }[] = [
  { title: 'Score', stages: ['enrich', 'score'] },
  { title: 'Tailor CV', stages: ['draft'] },
  { title: 'Write cover letter', stages: ['cover'] },
  { title: 'Apply', stages: ['apply'] },
]

export const waitsFor = (job: JobSummary, stages: string[]) => job.waiting_for.some((stage) => stages.includes(stage))

/** What calls a model in each step, as Models and limits lists it; the step's main one is the one its header shows. */
export const MODEL_STAGES: { id: string; step: StepId; title: string; main?: boolean }[] = [
  { id: 'discover', step: 'find', title: 'Read career pages' },
  { id: 'enrich', step: 'find', title: 'Read postings', main: true },
  { id: 'score', step: 'score', title: 'Score jobs', main: true },
  { id: 'draft', step: 'draft', title: 'Write CVs', main: true },
  { id: 'judge', step: 'draft', title: 'Check CVs' },
  { id: 'cover', step: 'draft', title: 'Write cover letters' },
  { id: 'apply', step: 'apply', title: 'Fill in forms', main: true },
  { id: 'answer', step: 'apply', title: 'Answer questions' },
  { id: 'mail', step: 'track', title: 'Read replies', main: true },
]
