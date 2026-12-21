import type { Status } from '@/api/types'

export function formatDate(value: string | null): string {
  if (!value) return '—'
  return new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}

export function formatTime(value: string): string {
  return new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export const label = (value: string) => value.replaceAll('_', ' ')

/** "needs_manual" -> "Needs manual" */
export const sentence = (value: string) => {
  const text = label(value)
  return text.charAt(0).toUpperCase() + text.slice(1)
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

// Colour per status group: what waits for the person, what is out, what moved on.
export const STATUS_TONE: Record<Status, string> = {
  discovered: 'bg-muted text-muted-foreground',
  scored: 'bg-muted text-foreground',
  gated_out: 'bg-muted text-muted-foreground line-through decoration-muted-foreground/50',
  drafted: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  ready: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  filling: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  awaiting_submit: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  needs_manual: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  blocked: 'bg-red-500/10 text-red-700 dark:text-red-300',
  submitted: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  replied: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  interview: 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200',
  offer: 'bg-emerald-600 text-white',
  rejected: 'bg-muted text-muted-foreground',
  ghosted: 'bg-muted text-muted-foreground',
  skipped: 'bg-muted text-muted-foreground',
}

export function scoreTone(score: number | null): string {
  if (score === null) return 'bg-muted text-muted-foreground'
  if (score >= 85) return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
  if (score >= 75) return 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
  if (score >= 60) return 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
  return 'bg-muted text-muted-foreground'
}

/** Some job sites run a bold heading into its text ("**The role**We are…", or with four stars, which Markdown shows as they are):
 * puts the heading and the text in paragraphs of their own. Rows of stars written as decoration are left out. */
export function splitHeadings(markdown: string): string {
  return markdown.replace(/ ?(?:\\\*){2,} ?/g, '').replace(/(?:^|(?<=\*{4}))\*{4}([^*\n]+)\*{4}/gm, '\n\n**$1**\n\n').replace(/^(\*\*[^*\n]+\*\*)(?=[A-Z])/gm, '$1\n\n')
}
