import type { JobSummary, Overview } from '@/api/types'

export type StepId = 'find' | 'score' | 'draft' | 'apply' | 'track'

export interface Step {
  id: StepId
  title: string
  stages: string[] // the pipeline stages asked for; the server adds what they need (pipeline/runner.py complete)
}

/** What a run can do, in the order it does it. */
export const STEPS: Step[] = [
  { id: 'find', title: 'Find jobs', stages: ['discover', 'enrich'] },
  { id: 'score', title: 'Score', stages: ['score'] },
  { id: 'draft', title: 'Tailor CV', stages: ['draft'] },
  { id: 'apply', title: 'Apply', stages: ['apply'] },
  { id: 'track', title: 'Check replies', stages: ['track'] },
]

/** What the Run dialog remembers in this browser. The daily run has steps of its own. */
export interface RunChoice {
  steps: StepId[]
  dryRun: boolean
}
export const DEFAULT_CHOICE: RunChoice = { steps: ['find', 'score', 'draft', 'track'], dryRun: false }

/** The stored choice, without steps there no longer are. */
export function choiceOf(stored: Partial<RunChoice>): RunChoice {
  const choice = { ...DEFAULT_CHOICE, ...stored }
  return { ...choice, steps: STEPS.map((step) => step.id).filter((id) => choice.steps.includes(id)) }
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

/** The model steps, as Models lists them. */
export const MODEL_STAGES: { id: string; title: string }[] = [
  { id: 'discover', title: 'Read career pages' },
  { id: 'enrich', title: 'Read postings' },
  { id: 'score', title: 'Score jobs' },
  { id: 'draft', title: 'Write CVs' },
  { id: 'judge', title: 'Check CVs' },
  { id: 'cover', title: 'Write cover letters' },
  { id: 'apply', title: 'Fill in forms' },
  { id: 'answer', title: 'Answer questions on forms' },
  { id: 'mail', title: 'Read replies' },
]

/** The model a program is really given: one of the other program is left out (llm/client.py model_for). */
export function modelFor(provider: 'claude' | 'codex', model: string | null): string {
  const others = provider === 'codex' ? /claude|^(sonnet|opus|haiku|fable)\b/i : /^(gpt|codex|o\d)/i
  return model === null || others.test(model) ? '' : model
}
