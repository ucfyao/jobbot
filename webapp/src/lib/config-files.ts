import type { FormFile } from '@/api/types'

/** The line (from 1) of a key in a YAML text: "gate.match_threshold" is looked for as "gate:", then
 * "match_threshold:" after it. The deepest key that is there counts; line 1 when none is. */
export function lineOf(text: string, path: string): number {
  const lines = text.split('\n')
  let line = 0
  for (const key of path.split('.').filter((part) => part && !/^\d+$/.test(part))) {
    const at = lines.findIndex((l, i) => i >= line && l.replace(/^[\s-]*/, '').startsWith(`${key}:`))
    if (at < 0) break
    line = at
  }
  return line + 1
}

/** The block of the Settings page that edits each file. */
export const BLOCK_OF: Record<FormFile, string> = {
  'profile.yaml': 'details',
  'answers.yaml': 'fixed-answers',
  'settings.yaml': 'run-settings',
  'employers.yaml': 'companies',
}

/** The first file a list of config errors ("profile.yaml: line 3: …") names that the dashboard edits. */
export function brokenFile(errors: string[]): FormFile | null {
  const names = errors.map((error) => error.split(':')[0])
  return names.find((name): name is FormFile => name in BLOCK_OF) ?? null
}
