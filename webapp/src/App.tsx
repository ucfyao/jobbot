import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { addNote, deleteNote, getBoard, getJob, getJobs, getMail, getSetup, getStatus, getTask, moveLane, recordOutcome, redraft, review, saveCv, saveDescription, startRun } from '@/api/client'
import type { SetupId } from '@/api/types'
import type { JobDetail, Lane, Outcome } from '@/api/types'
import { AddJobDialog } from '@/components/add-job-dialog'
import { AppSidebar, type Page } from '@/components/app-sidebar'
import { BoardPage } from '@/components/board-page'
import { JobSheet } from '@/components/job-sheet'
import { type Filters, JobsPage } from '@/components/jobs-page'
import { SiteHeader } from '@/components/site-header'
import { type SettingsTab, SettingsPage } from '@/components/settings/settings-page'
import { MailPage } from '@/components/mail-page'
import { RunConsole } from '@/components/run/run-console'
import { ConfigErrors, SetupChecklist } from '@/components/setup-checklist'
import { StatsPage } from '@/components/stats-page'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText } from '@/lib/format'
import { cn } from '@/lib/utils'

const TITLES: Record<Page, string> = { jobs: 'Applications', board: 'Interviews', mail: 'Emails', stats: 'Stats', settings: 'Settings' }
const DEFAULT_FILTERS: Filters = { status: ['drafted'], platform: [], minScore: null, search: '', sort: 'score', page: 1, pageSize: 50 }

export default function App() {
  const [storedPage, setPage] = useLocalStorageState<Page>('jobbot-page', 'jobs')
  const page: Page = storedPage in TITLES ? storedPage : 'jobs' // 'brief' and other pages that are gone
  const [saved, setSaved] = useLocalStorageState<Filters>('jobbot-filters', DEFAULT_FILTERS)
  const filters = { ...DEFAULT_FILTERS, ...saved }
  const [q, setQ] = useState(filters.search)
  const [selected, setSelected] = useState<number[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [open, setOpen] = useState<JobDetail | null>(null)
  const [consoleOpen, setConsoleOpen] = useState(false)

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
  const setup = useRefreshable(getSetup)
  const mail = useRefreshable(getMail)
  const board = useRefreshable(getBoard)
  const [settingsTab, setSettingsTab] = useLocalStorageState<SettingsTab>('jobbot-settings-tab', 'profile')
  const [settingsFile, setSettingsFile] = useState('profile.yaml')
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

  const [refreshKey, setRefreshKey] = useState(0)
  const refreshAll = useCallback(() => {
    setRefreshKey((k) => k + 1)
    overview.refresh()
    setup.refresh()
    mail.refresh()
    board.refresh()
    jobs.refresh()
    task.refresh()
    loadOpen()
  }, [overview.refresh, setup.refresh, mail.refresh, board.refresh, jobs.refresh, task.refresh, loadOpen]) // eslint-disable-line react-hooks/exhaustive-deps

  // While a task runs: its log often, the lists a little less (rows change as it goes). Otherwise slowly.
  const running = task.data?.running ?? false
  const waiting = task.data?.decisions.length ?? 0
  useEffect(() => {
    if (!running) {
      const id = setInterval(refreshAll, 10000)
      return () => clearInterval(id)
    }
    const fast = setInterval(task.refresh, 1500)
    const lists = setInterval(() => {
      overview.refresh()
      jobs.refresh()
      board.refresh()
    }, 2000)
    return () => {
      clearInterval(fast)
      clearInterval(lists)
    }
  }, [running, task.refresh, refreshAll]) // eslint-disable-line react-hooks/exhaustive-deps

  const [wasRunning, setWasRunning] = useState(false)
  useEffect(() => {
    if (wasRunning && !running) {
      refreshAll()
      const done = task.data
      if (done?.error) toast.error(`${done.label} failed`, { description: done.error })
      else if (done) toast.success(`${done.label} finished`, { description: done.summary || done.events.filter((e) => e.kind !== 'start').at(-1)?.text })
    }
    setWasRunning(running)
  }, [running]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (waiting) setConsoleOpen(true)
  }, [waiting])

  useEffect(() => {
    if (overview.error) toast.error('Cannot reach jobbot serve', { id: 'connection', description: overview.error.message })
    else toast.dismiss('connection')
  }, [overview.error])

  const touched = new Set((task.data?.events ?? []).flatMap((e) => (e.application_id !== null ? [e.application_id] : [])))
  const busyId = task.data?.running ? (task.data.current?.application_id ?? null) : null

  // The open application's place in the current list page, to step through it. None on the board.
  const items = jobs.data?.items ?? []
  const index = openId === null || page !== 'jobs' ? -1 : items.findIndex((job) => job.application_id === openId)
  const prevId = index > 0 ? items[index - 1].application_id : null
  const nextId = index >= 0 && index < items.length - 1 ? items[index + 1].application_id : null

  // The application sheet opens over the list and over the interview board.
  const sheetPage = page === 'jobs' || page === 'board'

  function goPage(next: Page) {
    if (next !== page) setOpenId(null) // the open application belongs to the page it was opened from
    setPage(next)
  }

  async function editCv(id: number, text: string): Promise<boolean> {
    try {
      await saveCv(id, text)
      toast.success('CV saved', { description: 'The PDF was printed again from your text.' })
      refreshAll()
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    }
  }

  async function regenerate(id: number, master: string, requests: string): Promise<boolean> {
    try {
      await redraft(id, master, requests)
      task.refresh() // its progress shows in the header; the result comes as a toast
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    }
  }

  async function move(id: number, lane: Lane) {
    try {
      await moveLane(id, lane)
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  async function reviewOpen(decision: 'ready' | 'skip') {
    if (!open) return
    const following = nextId ?? prevId // reviewed drafts leave the "drafted" list: go on to the next one
    await decide([open.application_id], decision)
    setOpenId(following)
  }

  function openSettings(tab: SettingsTab, file?: string) {
    setSettingsTab(tab)
    if (file) setSettingsFile(file)
    setPage('settings')
    setOpenId(null)
  }

  function goSetup(id: SetupId) {
    if (id === 'profile') openSettings('profile')
    else if (id === 'masters') openSettings('profile', 'masters/')
    else if (id === 'searches') openSettings('search')
    else if (id === 'first_run') setConsoleOpen(true)
    else openSettings('integrations') // sign-ins, Gmail and the daily run
  }

  // A file that does not load opens in the page that lists it: your CVs and preferences in Profile, the rest in Advanced.
  function openBrokenFile(errors: string[]) {
    const name = errors[0]?.split(':')[0] ?? ''
    if (name === 'preferences.md' || name.startsWith('masters/')) openSettings('profile', name)
    else openSettings('advanced', name || 'settings.yaml')
  }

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

  async function describe(id: number, text: string) {
    try {
      await saveDescription(id, text)
      toast.success('Description saved', {
        description: 'It is scored on the next run.',
        action: { label: 'Score now', onClick: () => startRun(['score']).catch((error) => toast.error(errorText(error))) },
      })
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  async function saveNote(id: number, text: string): Promise<boolean> {
    try {
      await addNote(id, text)
      refreshAll()
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    }
  }

  async function removeNote(id: number, noteId: number) {
    try {
      await deleteNote(id, noteId)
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

  // Keys while an application is open: J/K or arrows to move, R ready, S skip, Esc close.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement
      if (openId === null || e.metaKey || e.ctrlKey || e.altKey) return
      if (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"]')) return
      const key = e.key.toLowerCase()
      if ((key === 'j' || key === 'arrowdown') && nextId !== null) setOpenId(nextId)
      else if ((key === 'k' || key === 'arrowup') && prevId !== null) setOpenId(prevId)
      else if (key === 'r' && open?.status === 'drafted') reviewOpen('ready')
      else if (key === 's' && open?.status === 'drafted') reviewOpen('skip')
      else if (key === 'escape') setOpenId(null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // re-bound each render: it reads the current list and open application

  return (
    <SidebarProvider style={{ '--sidebar-width': '15rem' } as React.CSSProperties}>
      <AppSidebar page={page} onPage={goPage} overview={overview.data} mailPending={mail.data?.pending.length ?? 0} />
      {/* Flat layout: only the content scrolls; the sidebar and header stay put. */}
      <SidebarInset className="h-svh overflow-hidden">
        <SiteHeader
          title={TITLES[page]}
          task={task.data}
          overview={overview.data}
          mailConnected={mail.data?.account.connected ?? false}
          onShowConsole={() => setConsoleOpen(true)}
          onStarted={() => {
            setConsoleOpen(true)
            task.refresh()
          }}
          onAddJob={() => setAddOpen(true)}
          onError={(m) => toast.error(m)}
        />
        {/* With an application open on a wide screen, the list keeps the room left of the sheet. */}
        <div className={cn('min-h-0 flex-1 overflow-y-auto p-4 transition-[padding] lg:p-6', open && sheetPage && 'xl:pr-[44rem]')}>
          {page !== 'settings' && <ConfigErrors errors={setup.data?.errors ?? []} onFix={() => openBrokenFile(setup.data?.errors ?? [])} />}
          {page === 'jobs' && <SetupChecklist setup={setup.data} onGo={goSetup} />}
          {page === 'jobs' && (
            <JobsPage
              overview={overview.data}
              jobs={jobs.data}
              loading={jobs.loading}
              filters={filters}
              onFilters={changeFilters}
              selected={selected}
              onSelect={setSelected}
              openId={openId}
              onOpen={setOpenId}
              onReview={decide}
              touched={touched}
              busyId={busyId}
            />
          )}
          {page === 'board' && <BoardPage board={board.data} openId={openId} onOpen={setOpenId} onMove={move} />}
          {page === 'stats' && <StatsPage />}
          {page === 'settings' && (
            <SettingsPage busy={Boolean(task.data?.running)} tab={settingsTab} onTab={setSettingsTab} file={settingsFile} onFile={setSettingsFile} />
          )}
          {page === 'mail' && (
            <MailPage mail={mail.data} onChange={refreshAll} busy={Boolean(task.data?.running)} onSetup={() => openSettings('integrations')} />
          )}
        </div>
        <RunConsole
          task={task.data}
          open={consoleOpen}
          onOpenChange={setConsoleOpen}
          onOpenJob={(id) => {
            if (page !== 'jobs' && page !== 'board') setPage('jobs')
            setOpenId(id)
          }}
          onChange={refreshAll}
          onError={(m) => toast.error(m)}
          refreshKey={refreshKey}
        />
      </SidebarInset>
      <JobSheet
        job={sheetPage ? open : null}
        position={index >= 0 ? { index: index + (filters.page - 1) * filters.pageSize, total: jobs.data?.total ?? 0 } : null}
        onPrev={prevId === null ? null : () => setOpenId(prevId)}
        onNext={nextId === null ? null : () => setOpenId(nextId)}
        onClose={() => setOpenId(null)}
        onReview={reviewOpen}
        onOutcome={(value, note) => open && outcome(open.application_id, value, note)}
        onDescription={(text) => (open ? describe(open.application_id, text) : Promise.resolve())}
        onAddNote={(text) => (open ? saveNote(open.application_id, text) : Promise.resolve(false))}
        onDeleteNote={(noteId) => open && removeNote(open.application_id, noteId)}
        onSaveCv={(text) => (open ? editCv(open.application_id, text) : Promise.resolve(false))}
        onRedraft={(master, requests) => (open ? regenerate(open.application_id, master, requests) : Promise.resolve(false))}
        busy={running}
      />
      <AddJobDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={(id) => {
          if (id !== null) {
            // A new job is not scored yet, so the usual filters would hide it from the list.
            changeFilters({ status: [], platform: [], minScore: null, search: '' })
            setPage('jobs')
            setOpenId(id)
          }
          refreshAll()
        }}
      />
    </SidebarProvider>
  )
}
