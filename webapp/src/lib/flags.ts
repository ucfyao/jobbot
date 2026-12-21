import type { JobDetail } from '@/api/types'

export const TODO = /\[todo[^\]]*\]?/i // a gap the model left in the cover letter

// Problems to fix before sending: a gap in the letter, or something the checks say is wrong or made up.
// The rest (style words, the checker's remarks) is good to know and stays folded.
const MUST_FIX =
  /^(cover: (has \[TODO\]|LLM self-talk|Must start)|Fabricated skill|Company '|Project '|Education '|Not in the base resume|Missing required|LLM self-talk|invalid output)/
export const LETTER_GAP = 'The cover letter has a gap to fill in'
const ADDED = /^Added for this job \([^)]*\): /

export function mustFix(flags: string[]): string[] {
  return flags.filter((flag) => MUST_FIX.test(flag)).map((flag) => (flag.startsWith('cover: has [TODO]') ? LETTER_GAP : flag))
}

/** Skills the CV claims that the person's own files do not name, as one line; null when there are none. */
export function addedSkills(flags: string[]): string | null {
  return flags.find((flag) => ADDED.test(flag))?.replace(ADDED, '') ?? null
}

export function remarks(flags: string[]): string[] {
  return flags.filter((flag) => !MUST_FIX.test(flag) && !ADDED.test(flag)).map((flag) => flag.replace(/^judge: /, ''))
}

export const coverHasGap = (job: JobDetail) => TODO.test(job.cover_text ?? '')

/** Whether the CV was kept although the checks did not pass it: then their remarks matter. */
export function checksFailed(job: JobDetail): boolean {
  const drafted = job.events.findLast((e) => /approved|failed_validation|exhausted_retries/.test(e.note))
  return drafted !== undefined && /judge_warning|failed_validation|exhausted_retries/.test(drafted.note)
}

/** Why the application is where it is: the note on its latest move there. */
export function whyHere(job: JobDetail): string {
  return job.events.findLast((e) => e.to_status === job.status && e.from_status !== e.to_status)?.note ?? ''
}
