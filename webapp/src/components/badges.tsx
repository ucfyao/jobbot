import { Badge } from '@/components/ui/badge'
import type { Status } from '@/api/types'
import { scoreTone, STATUS_TONE, statusText } from '@/lib/format'
import { cn } from '@/lib/utils'

export function StatusBadge({ status, text, className }: { status: Status; text?: string; className?: string }) {
  return (
    <Badge variant="secondary" className={cn('font-medium', STATUS_TONE[status], className)}>
      {text ?? statusText(status)}
    </Badge>
  )
}

export function ScoreBadge({ score }: { score: number | null }) {
  return (
    <span
      className={cn(
        'inline-flex h-6 min-w-9 items-center justify-center rounded-md px-1.5 text-xs font-semibold tabular-nums',
        scoreTone(score),
      )}
      title={score === null ? 'Not scored yet' : `Fit score ${score}/100`}
    >
      {score ?? '—'}
    </span>
  )
}
