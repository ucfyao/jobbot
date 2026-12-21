import type { JobSummary, Overview } from '@/api/types'

export type StepId = 'find' | 'score' | 'draft' | 'approve' | 'cover' | 'apply' | 'track'

export interface Step {
  id: StepId
  title: string
  stages: string[] // the pipeline stages it runs
  about: string
}

/** What a run can do, in the order it does it. */
export const STEPS: Step[] = [
  { id: 'find', title: 'Find jobs', stages: ['discover', 'enrich'], about: 'Searches your sites and reads each new posting.' },
  { id: 'score', title: 'Score', stages: ['score'], about: 'Compares each job with your CV. Low scores are left out.' },
  { id: 'draft', title: 'Write CV', stages: ['draft'], about: 'Tailors your CV to each job that passed.' },
  { id: 'approve', title: 'Approve CV', stages: ['approve'], about: 'Ticked: good CVs move to Ready on their own. Not ticked: you review each one.' },
  { id: 'cover', title: 'Cover letter', stages: ['cover'], about: 'Writes a letter for each application marked Ready that has none.' },
  { id: 'apply', title: 'Apply', stages: ['apply'], about: 'Fills in the form of each application marked Ready.' },
  { id: 'track', title: 'Check replies', stages: ['track'], about: 'Reads recruiting emails and flags applications with no answer.' },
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

/** "3 to score": what waits for a step. */
export function waitingText(id: StepId, overview: Overview | null) {
  const waits = WAITS[id]
  return waits && overview ? `${overview.waiting[waits[0]] ?? 0} ${waits[1]}` : ''
}

/** Steps that can run on chosen applications. Score reads the posting first when that is still to do. */
export const CHOSEN_STEPS: { title: string; stages: string[] }[] = [
  { title: 'Score', stages: ['enrich', 'score'] },
  { title: 'Write CV', stages: ['draft'] },
  { title: 'Write cover letter', stages: ['cover'] },
  { title: 'Apply', stages: ['apply'] },
]

export const waitsFor = (job: JobSummary, stages: string[]) => job.waiting_for.some((stage) => stages.includes(stage))
