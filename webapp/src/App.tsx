import { useCallback, useEffect, useState } from 'react'
import { getJob, getJobs, getStatus, getTask, recordOutcome, review } from './api/client'
import type { JobDetail, Moved, Outcome, Sort, Status } from './api/types'
import { STATUSES } from './api/types'
import { BriefPage } from './components/BriefPage'
import { JobPanel } from './components/JobPanel'
import { JobsTable } from './components/JobsTable'
import { StatusPills } from './components/Pills'
import { StatsPage } from './components/StatsPage'
import { TaskPanel } from './components/TaskPanel'
import { useLocalStorageState } from './hooks/useLocalStorageState'
import { useRefreshable } from './hooks/useRefreshable'
import { useTheme } from './hooks/useTheme'
import { label } from './lib'

type Tab = 'jobs' | 'stats' | 'brief'
const PLATFORMS = ['linkedin', 'seek', 'indeed', 'glassdoor', 'greenhouse', 'lever', 'ashby', 'workday', 'company_site', 'email', 'manual']

function App() {
  const { theme, toggleTheme } = useTheme()
  const [tab, setTab] = useLocalStorageState<Tab>('jobbot-tab', 'jobs')
  const [status, setStatus] = useLocalStorageState<Status[]>('jobbot-filter-status', ['drafted'])
  const [platform, setPlatform] = useLocalStorageState<string[]>('jobbot-filter-platform', [])
  const [minScore, setMinScore] = useLocalStorageState<number | null>('jobbot-filter-min-score', null)
  const [sort, setSort] = useLocalStorageState<Sort>('jobbot-sort', 'score')
  const [pageSize, setPageSize] = useLocalStorageState('jobbot-page-size', 50)
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState<number[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [open, setOpen] = useState<JobDetail | null>(null)
  const [error, setError] = useState('')
  const [showTask, setShowTask] = useState(false)

  useEffect(() => {
    const t = setTimeout(() => setQ(search), 300)
    return () => clearTimeout(t)
  }, [search])

  useEffect(() => {
    setPage(1)
    setSelected([])
  }, [status, platform, minScore, q, sort, pageSize])

  const overview = useRefreshable(getStatus)
  const task = useRefreshable(getTask)
  const jobs = useRefreshable(
    () => getJobs({ status, platform, min_score: minScore, q, sort, page, page_size: pageSize }),
    [status, platform, minScore, q, sort, page, pageSize],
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

  // Poll: fast while something runs (to show its log and questions), slow otherwise.
  const running = task.data?.running ?? false
  const waiting = task.data?.decisions.length ?? 0
  useEffect(() => {
    const id = setInterval(running ? task.refresh : refreshAll, running ? 1500 : 10000)
    return () => clearInterval(id)
  }, [running, task.refresh, refreshAll])

  // When a task finishes, what it changed shows up at once.
  const [wasRunning, setWasRunning] = useState(false)
  useEffect(() => {
    if (wasRunning && !running) refreshAll()
    setWasRunning(running)
  }, [running]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (waiting) setShowTask(true)
  }, [waiting])

  function report(moved: Moved[]) {
    const failed = moved.filter((m) => m.error)
    setError(failed.map((m) => `${m.application_id}: ${m.error}`).join('; '))
  }

  async function decide(ids: number[], decision: 'ready' | 'skip') {
    try {
      report(await review(ids, decision))
      setSelected([])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    refreshAll()
  }

  async function outcome(id: number, value: Outcome, note: string) {
    try {
      await recordOutcome(id, value, note)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
    refreshAll()
  }

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((x) => x !== value) : [...list, value])
  const page_count = Math.max(1, Math.ceil((jobs.data?.total ?? 0) / pageSize))
  const connection = overview.error || jobs.error

  return (
    <div className={`app${open && tab === 'jobs' ? ' with-panel' : ''}`}>
      <header className="app-header">
        <h1>jobbot</h1>
        <nav className="tabs">
          {(['jobs', 'stats', 'brief'] as Tab[]).map((t) => (
            <button key={t} type="button" className={tab === t ? 'tab tab-active' : 'tab'} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
        <div className="header-actions">
          <button
            type="button"
            className={`task-toggle${running ? ' task-running' : ''}${waiting ? ' task-waiting' : ''}`}
            onClick={() => setShowTask((v) => !v)}
          >
            {waiting ? `${waiting} waiting for you` : running ? `${task.data?.label} …` : 'Run'}
          </button>
          <button type="button" className="icon-button" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === 'dark' ? '☀' : '☾'}
          </button>
        </div>
      </header>

      {connection && <div className="error-banner">Cannot reach jobbot serve: {connection.message}</div>}
      {error && (
        <div className="error-banner" onClick={() => setError('')}>
          {error}
        </div>
      )}
      {showTask && <TaskPanel task={task.data} onChange={refreshAll} onError={setError} />}

      {tab === 'jobs' && (
        <>
          {overview.data && (
            <StatusPills overview={overview.data} active={status} onPick={(s) => setStatus([s])} />
          )}
          <div className="filters">
            <input
              className="search"
              placeholder="Company, role or place"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <details className="dropdown">
              <summary>{status.length ? status.map(label).join(', ') : 'Any status'}</summary>
              <div className="dropdown-menu">
                <button type="button" onClick={() => setStatus([])}>
                  Any status
                </button>
                {STATUSES.map((s) => (
                  <label key={s} className="check">
                    <input type="checkbox" checked={status.includes(s)} onChange={() => setStatus(toggle(status, s))} />
                    {label(s)}
                  </label>
                ))}
              </div>
            </details>
            <details className="dropdown">
              <summary>{platform.length ? platform.join(', ') : 'Any source'}</summary>
              <div className="dropdown-menu">
                {PLATFORMS.map((p) => (
                  <label key={p} className="check">
                    <input type="checkbox" checked={platform.includes(p)} onChange={() => setPlatform(toggle(platform, p))} />
                    {p}
                  </label>
                ))}
              </div>
            </details>
            <select value={minScore ?? ''} onChange={(e) => setMinScore(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Any score</option>
              <option value="60">60+</option>
              <option value="75">75+</option>
              <option value="85">85+</option>
            </select>
            {selected.length > 0 && (
              <div className="bulk">
                <span>{selected.length} selected</span>
                <button type="button" className="primary" onClick={() => decide(selected, 'ready')}>
                  Ready
                </button>
                <button type="button" onClick={() => decide(selected, 'skip')}>
                  Skip
                </button>
              </div>
            )}
          </div>

          <JobsTable
            jobs={jobs.data?.items ?? []}
            sort={sort}
            onSort={setSort}
            selected={selected}
            onSelect={setSelected}
            openId={openId}
            onOpen={setOpenId}
          />

          {(jobs.data?.total ?? 0) > 0 && (
            <div className="pagination">
              <span className="muted">
                {jobs.data?.total} applications · page {page} of {page_count}
              </span>
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                ← Prev
              </button>
              <button type="button" disabled={page >= page_count} onClick={() => setPage(page + 1)}>
                Next →
              </button>
              <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
                {[25, 50, 100, 200].map((n) => (
                  <option key={n} value={n}>
                    {n} / page
                  </option>
                ))}
              </select>
            </div>
          )}

          {open && (
            <JobPanel
              key={open.application_id}
              job={open}
              onClose={() => setOpenId(null)}
              onReview={(decision) => decide([open.application_id], decision)}
              onOutcome={(value, note) => outcome(open.application_id, value, note)}
            />
          )}
        </>
      )}
      {tab === 'stats' && <StatsPage />}
      {tab === 'brief' && <BriefPage version={task.data?.finished_at ?? ''} />}
    </div>
  )
}

export default App
