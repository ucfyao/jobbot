import { cn } from '@/lib/utils'

/** The two stars of the Run button, also beside Auto apply. index.css colours and moves them. */
export function RunStars({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={cn('run-stars', className)}>
      <path d="M10 3c.7 6.3 2.7 8.3 9 9-6.3.7-8.3 2.7-9 9-.7-6.3-2.7-8.3-9-9 6.3-.7 8.3-2.7 9-9z" />
      <path d="M19.5 1.5c.3 2.5 1 3.2 3.5 3.5-2.5.3-3.2 1-3.5 3.5-.3-2.5-1-3.2-3.5-3.5 2.5-.3 3.2-1 3.5-3.5z" />
    </svg>
  )
}
