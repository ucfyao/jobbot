import { ChevronRightIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getJobs } from '@/api/client'
import type { JobSummary } from '@/api/types'
import { Button } from '@/components/ui/button'
import { errorText, statusText } from '@/lib/format'
import { cn } from '@/lib/utils'

const MOST = 50 // the latest ones; the rest are in All

interface Props {
  count: number // without those of `besides`
  besides: number[] // skipped a moment ago: they still have their row in the list
  refreshKey: number
  openId: number | null
  onOpen: (id: number) => void
  onRestore: (id: number) => void
}

/** Under Matched: what was skipped, folded away, each with the way back. */
export function SkippedFold({ count, besides, refreshKey, openId, onOpen, onRestore }: Props) {
  const [open, setOpen] = useState(false)
  const [jobs, setJobs] = useState<JobSummary[] | null>(null)
  const [error, setError] = useState('')
  const rows = jobs?.filter((job) => !besides.includes(job.application_id)) ?? []
  useEffect(() => {
    if (!open) return
    let current = true
    getJobs({ status: ['skipped'], platform: [], min_score: null, q: '', sort: 'updated', page: 1, page_size: MOST }).then(
      (page) => {
        if (!current) return
        setJobs(page.items)
        setError('')
      },
      (e) => current && setError(errorText(e)),
    )
    return () => {
      current = false
    }
  }, [open, count, refreshKey])

  return (
    <section aria-label={statusText('skipped')} className="border-t">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-sm text-foreground/70 hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      >
        <ChevronRightIcon className={cn('size-4 transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
        {statusText('skipped')} <span className="tabular-nums">{count}</span>
      </button>
      {open && error && <p className="px-3 pb-3 text-sm text-destructive">{error}</p>}
      {open && jobs && (
        <ul className="divide-y border-t">
          {rows.map((job) => (
            <li key={job.application_id} className={cn('flex items-center hover:bg-muted/50', openId === job.application_id && 'bg-muted shadow-[inset_2px_0_0_var(--primary)] hover:bg-muted')}>
              <button
                type="button"
                aria-current={openId === job.application_id}
                onClick={() => onOpen(job.application_id)}
                className="min-w-0 flex-1 cursor-pointer truncate py-2.5 pr-2 pl-9 text-left text-sm text-foreground/70 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11"
              >
                {job.company} · {job.title}
              </button>
              <Button variant="ghost" size="sm" className="mr-2 pointer-coarse:h-11" aria-label={`Undo skip: ${job.company}, ${job.title}`} onClick={() => onRestore(job.application_id)}>
                Undo
              </Button>
            </li>
          ))}
          {count > rows.length && <li className="px-9 py-2.5 text-xs text-foreground/70">The latest {rows.length}. The rest are in All, under Status: {statusText('skipped')}.</li>}
        </ul>
      )}
    </section>
  )
}
