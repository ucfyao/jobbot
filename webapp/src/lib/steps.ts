import type { JobSummary, Overview } from '@/api/types'

export type StepId = 'find' | 'score' | 'draft' | 'approve' | 'cover' | 'apply' | 'track'

export interface Step {
  id: StepId
  title: string
  stages: string[] // the pipeline stages it runs
  about?: string // only when the title does not say it
}

/** What a run can do, in the order it does it. */
export const STEPS: Step[] = [
  { id: 'find', title: 'Find jobs', stages: ['discover', 'enrich'] },
  { id: 'score', title: 'Score', stages: ['score'] },
  { id: 'draft', title: 'Tailor CV', stages: ['draft'] },
  { id: 'approve', title: 'Approve CV', stages: ['approve'], about: 'Moves good CVs to Ready for you. One with something to check always waits for your review.' },
  { id: 'cover', title: 'Cover letter', stages: ['cover'] },
  { id: 'apply', title: 'Apply', stages: ['apply'] },
  { id: 'track', title: 'Check replies', stages: ['track'] },
]

/** What the Run dialog remembers in this browser. The daily run has steps of its own. */
export interface RunChoice {
  steps: StepId[]
  dryRun: boolean
}
export const DEFAULT_CHOICE: RunChoice = { steps: ['find', 'score', 'draft', 'cover', 'track'], dryRun: false }

const WAITS: Partial<Record<StepId, [stage: string, text: string]>> = {
  score: ['score', 'to score'],
  draft: ['draft', 'to write'],
  approve: ['approve', 'to review'],
  cover: ['cover', 'to write'],
  apply: ['apply', 'ready'],
}

/** What waits for a step: how many, and in words ("3 to score"). */
export function waiting(id: StepId, overview: Overview | null) {
  const waits = WAITS[id]
  const count = (waits && overview?.waiting[waits[0]]) ?? 0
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
