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

const ABOUT_YOU: FormFile[] = ['profile.yaml', 'answers.yaml']
const RUN: FormFile[] = ['settings.yaml', 'employers.yaml', 'sites.yaml']

/** The first file a list of config errors ("profile.yaml: line 3: …") names that the dashboard edits, and where. */
export function brokenFile(errors: string[]): { file: FormFile; page: 'about' | 'run' } | null {
  for (const error of errors) {
    const name = error.split(':')[0]
    const about = ABOUT_YOU.find((file) => file === name)
    if (about) return { file: about, page: 'about' }
    const run = RUN.find((file) => file === name)
    if (run) return { file: run, page: 'run' }
  }
  return null
}
