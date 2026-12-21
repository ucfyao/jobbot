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

/** What the person reads for each status. domain/state.py has the same words for the brief and the terminal. */
const STATUS_TEXT: Record<Status, string> = {
  discovered: 'Getting ready',
  scored: 'Getting ready',
  gated_out: 'Not a match',
  drafted: 'New',
  ready: 'Applying',
  filling: 'Applying',
  awaiting_submit: 'Applying',
  needs_manual: 'Your turn',
  blocked: 'Your turn',
  submitted: 'Applied',
  replied: 'Replied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  ghosted: 'No reply',
  skipped: 'Skipped',
}

export const statusText = (status: Status) => STATUS_TEXT[status]

/** "Sydney, New South Wales, Australia" -> "Sydney" */
export const shortPlace = (location: string) => location.split(',')[0].trim()

/** "AUD 110,000-130,000/yearly" -> "AUD 110k-130k"; anything else as it is. */
export const shortPay = (salary: string) => salary.replace(/(\d+),000\b/g, '$1k').replace(/\/yearly$/, '')

/** "today", "3d ago": how long ago, by the calendar. */
export function since(value: string): string {
  const day = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const days = Math.round((day(new Date()) - day(new Date(value))) / 86_400_000)
  return days <= 0 ? 'today' : `${days}d ago`
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

// Colour per status group: what waits for the person, what is out, what moved on.
export const STATUS_TONE: Record<Status, string> = {
  discovered: 'bg-muted text-foreground/70',
  scored: 'bg-muted text-foreground',
  gated_out: 'bg-muted text-foreground/70 line-through decoration-muted-foreground/50',
  drafted: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  ready: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  filling: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  awaiting_submit: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  needs_manual: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  blocked: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  submitted: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  replied: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  interview: 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200',
  offer: 'bg-emerald-600 text-white',
  rejected: 'bg-muted text-foreground/70',
  ghosted: 'bg-muted text-foreground/70',
  skipped: 'bg-muted text-foreground/70',
}

export function scoreTone(score: number | null): string {
  if (score === null) return 'bg-muted text-foreground/70'
  if (score >= 85) return 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
  if (score >= 75) return 'bg-sky-500/15 text-sky-800 dark:text-sky-300'
  if (score >= 60) return 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
  return 'bg-muted text-foreground/70'
}

/** Some job sites run a bold heading into its text ("**The role**We are…", or with four stars, which Markdown shows as they are):
 * puts the heading and the text in paragraphs of their own. Rows of stars written as decoration are left out. */
export function splitHeadings(markdown: string): string {
  return markdown.replace(/ ?(?:\\\*){2,} ?/g, '').replace(/(?:^|(?<=\*{4}))\*{4}([^*\n]+)\*{4}/gm, '\n\n**$1**\n\n').replace(/^(\*\*[^*\n]+\*\*)(?=[A-Z])/gm, '$1\n\n')
}

/** "applied 1, filled in 0, failed 0" as "applied 1": a run's counts without the ones that are nothing. */
export function plainSummary(summary: string): string {
  const [, counts, dry] = /^(.*?)( \(dry run: nothing sent\))?$/.exec(summary) ?? []
  const parts = counts?.split(', ') ?? []
  if (!parts.every((part) => /^[a-z ]+ \d+$/.test(part))) return summary
  return (parts.filter((part) => !part.endsWith(' 0')).join(', ') || 'Nothing to do') + (dry ?? '')
}
