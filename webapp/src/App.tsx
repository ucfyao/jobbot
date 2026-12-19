import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { getJob, getJobs, getStatus, getTask, recordOutcome, review } from '@/api/client'
import type { JobDetail, Outcome } from '@/api/types'
import { AppSidebar, type Page } from '@/components/app-sidebar'
import { BriefPage } from '@/components/brief-page'
import { JobSheet } from '@/components/job-sheet'
import { type Filters, JobsPage } from '@/components/jobs-page'
import { SiteHeader } from '@/components/site-header'
import { StatsPage } from '@/components/stats-page'
import { TaskSheet } from '@/components/task-sheet'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText } from '@/lib/format'

const TITLES: Record<Page, string> = { jobs: 'Applications', stats: 'Stats', brief: 'Latest brief' }
const DEFAULT_FILTERS: Filters = { status: ['drafted'], platform: [], minScore: null, search: '', sort: 'score', page: 1, pageSize: 50 }

export default function App() {
  const [page, setPage] = useLocalStorageState<Page>('jobbot-page', 'jobs')
  const [saved, setSaved] = useLocalStorageState<Filters>('jobbot-filters', DEFAULT_FILTERS)
  const filters = { ...DEFAULT_FILTERS, ...saved }
  const [q, setQ] = useState(filters.search)
  const [selected, setSelected] = useState<number[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [open, setOpen] = useState<JobDetail | null>(null)
  const [taskOpen, setTaskOpen] = useState(false)

  function changeFilters(change: Partial<Filters>) {
    // Any change but paging starts again from page 1 with nothing selected.
    setSaved((prev) => ({ ...DEFAULT_FILTERS, ...prev, ...change, page: change.page ?? 1 }))
    if (change.page === undefined) setSelected([])
  }

  useEffect(() => {
    const t = setTimeout(() => setQ(filters.search), 300)
    return () => clearTimeout(t)
  }, [filters.search])

  const overview = useRefreshable(getStatus)
  const task = useRefreshable(getTask)
  const jobs = useRefreshable(
    () =>
      getJobs({
        status: filters.status,
        platform: filters.platform,
        min_score: filters.minScore,
        q,
        sort: filters.sort,
        page: filters.page,
        page_size: filters.pageSize,
      }),
    [filters.status, filters.platform, filters.minScore, q, filters.sort, filters.page, filters.pageSize],
  )

  const loadOpen = useCallback(async () => {
    if (openId === null) return setOpen(null)
    try {
      setOpen(await getJob(openId))
    } catch {
      setOpen(null)
    }
  }, [openId])

  useEffect(() => {
    loadOpen()
  }, [loadOpen])

  const refreshAll = useCallback(() => {
    overview.refresh()
    jobs.refresh()
    task.refresh()
    loadOpen()
  }, [overview.refresh, jobs.refresh, task.refresh, loadOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  // Poll: fast while a task runs (its log and questions), slow otherwise.
  const running = task.data?.running ?? false
  const waiting = task.data?.decisions.length ?? 0
  useEffect(() => {
    const id = setInterval(running ? task.refresh : refreshAll, running ? 1500 : 10000)
    return () => clearInterval(id)
  }, [running, task.refresh, refreshAll])

  const [wasRunning, setWasRunning] = useState(false)
  useEffect(() => {
    if (wasRunning && !running) {
      refreshAll()
      const done = task.data
      if (done?.error) toast.error(`${done.label} failed`, { description: done.error })
      else if (done) toast.success(`${done.label} finished`, { description: done.lines.at(-1) })
    }
    setWasRunning(running)
  }, [running]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (waiting) setTaskOpen(true)
  }, [waiting])

  useEffect(() => {
    if (overview.error) toast.error('Cannot reach jobbot serve', { id: 'connection', description: overview.error.message })
    else toast.dismiss('connection')
  }, [overview.error])

  async function decide(ids: number[], decision: 'ready' | 'skip') {
    try {
      const moved = await review(ids, decision)
      const failed = moved.filter((m) => m.error)
      const done = moved.length - failed.length
      if (done) toast.success(`${done} marked ${decision}`, decision === 'ready' ? { description: 'Writing cover letters…' } : undefined)
      for (const m of failed) toast.error(`Application ${m.application_id}`, { description: m.error })
      setSelected([])
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  async function outcome(id: number, value: Outcome, note: string) {
    try {
      await recordOutcome(id, value, note)
      toast.success(`Recorded: ${value}`)
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  return (
    <SidebarProvider style={{ '--sidebar-width': '15rem' } as React.CSSProperties}>
      <AppSidebar variant="inset" page={page} onPage={setPage} overview={overview.data} />
      <SidebarInset>
        <SiteHeader title={TITLES[page]} task={task.data} onOpenTask={() => setTaskOpen(true)} />
        <main className="flex-1 p-4 lg:p-6">
          {page === 'jobs' && (
            <JobsPage
              overview={overview.data}
              jobs={jobs.data}
              filters={filters}
              onFilters={changeFilters}
              selected={selected}
              onSelect={setSelected}
              openId={openId}
              onOpen={setOpenId}
              onReview={decide}
            />
          )}
          {page === 'stats' && <StatsPage />}
          {page === 'brief' && <BriefPage version={task.data?.finished_at ?? ''} />}
        </main>
      </SidebarInset>
      <JobSheet
        key={open?.application_id}
        job={open}
        onClose={() => setOpenId(null)}
        onReview={(decision) => open && decide([open.application_id], decision)}
        onOutcome={(value, note) => open && outcome(open.application_id, value, note)}
      />
      <TaskSheet open={taskOpen} onOpenChange={setTaskOpen} task={task.data} onChange={refreshAll} onError={(m) => toast.error(m)} />
    </SidebarProvider>
  )
}
