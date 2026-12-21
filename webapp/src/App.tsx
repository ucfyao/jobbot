import { ArrowLeftIcon } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { addNote, deleteNote, getBoard, getJob, getJobs, getMail, getSetup, getStatus, getTask, moveLane, recordOutcome, redraft, review, saveCv, saveDescription, startRun } from '@/api/client'
import type { JobDetail, Lane, Outcome, SetupId } from '@/api/types'
import { AddJobDialog } from '@/components/add-job-dialog'
import { JobSheet } from '@/components/job-sheet'
import { type Filters, JobsPage } from '@/components/jobs-page'
import { MailBanner } from '@/components/mail/mail-dialog'
import { RunConsole } from '@/components/run/run-console'
import { SegmentTabs } from '@/components/segment-tabs'
import { SentTable } from '@/components/sent-table'
import { type SettingsTab, SettingsPage } from '@/components/settings/settings-page'
import { ConfigErrors, SetupChecklist } from '@/components/setup-checklist'
import { SiteHeader, type Tab } from '@/components/site-header'
import { StatsPage } from '@/components/stats-page'
import { Button } from '@/components/ui/button'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText } from '@/lib/format'
import { type Segment, segmentInfo, segmentOf } from '@/lib/segments'
import { sentOrder } from '@/lib/sent'
import { cn } from '@/lib/utils'

interface View {
  tab: Tab
  segment: Segment
}
const TABS: Tab[] = ['applications', 'stats', 'settings']
const DEFAULT_VIEW: View = { tab: 'applications', segment: 'review' }
const DEFAULT_FILTERS: Filters = { status: [], platform: [], minScore: null, search: '', sort: 'score', page: 1, pageSize: 50 }

export default function App() {
  // The old 'jobbot-page' key is ignored: the tab and the segment live in 'jobbot-view'.
  const [view, setView] = useLocalStorageState<View>('jobbot-view', DEFAULT_VIEW)
  const tab: Tab = TABS.includes(view?.tab) ? view.tab : 'applications'
  const segment = segmentOf(view?.segment)
  const [back, setBack] = useState<Tab>('applications') // where Settings' Back link returns to
  const [saved, setSaved] = useLocalStorageState<Filters>('jobbot-filters', DEFAULT_FILTERS)
  const filters = { ...DEFAULT_FILTERS, ...saved }
  const [q, setQ] = useState(filters.search)
  const [selected, setSelected] = useState<number[]>([])
  const [openId, setOpenId] = useState<number | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [open, setOpen] = useState<JobDetail | null>(null)
  const [consoleOpen, setConsoleOpen] = useState(false)
  const [closedOpen, setClosedOpen] = useState(false) // the Sent table's Closed group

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
  // All lists what the Status filter picks; every other segment lists its own statuses.
  const statuses = segment === 'all' ? filters.status : segmentInfo(segment).statuses
  const jobs = useRefreshable(
    () =>
      getJobs({
        status: statuses,
        platform: filters.platform,
        min_score: filters.minScore,
        q,
        sort: filters.sort,
        page: filters.page,
        page_size: filters.pageSize,
      }),
    [statuses, filters.platform, filters.minScore, q, filters.sort, filters.page, filters.pageSize],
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

  // The open application's place in what the segment shows, to step through it with J/K.
  const sent = segment === 'sent'
  const order = tab !== 'applications' ? [] : sent ? sentOrder(board.data, closedOpen) : (jobs.data?.items ?? []).map((job) => job.application_id)
  const index = openId === null ? -1 : order.indexOf(openId)
  const prevId = index > 0 ? order[index - 1] : null
  const nextId = index >= 0 && index < order.length - 1 ? order[index + 1] : null
  const position =
    index < 0 ? null : sent ? { index, total: order.length } : { index: index + (filters.page - 1) * filters.pageSize, total: jobs.data?.total ?? 0 }

  // The application sheet opens over Applications only.
  const sheetPage = tab === 'applications'

  function goTab(next: Tab) {
    if (next === tab) return
    setOpenId(null) // the open application belongs to the view it was opened from
    if (next === 'settings') setBack(tab)
    setView((v) => ({ ...DEFAULT_VIEW, ...v, tab: next }))
  }

  function goSegment(next: Segment) {
    if (next !== segment) {
      setOpenId(null)
      setSelected([])
      setSaved((prev) => ({ ...DEFAULT_FILTERS, ...prev, page: 1 }))
    }
    setView((v) => ({ ...DEFAULT_VIEW, ...v, tab: 'applications', segment: next }))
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
    const following = nextId ?? prevId // reviewed drafts leave "To review": go on to the next one
    await decide([open.application_id], decision)
    setOpenId(following)
  }

  function openSettings(settings: SettingsTab, file?: string) {
    setSettingsTab(settings)
    if (file) setSettingsFile(file)
    goTab('settings')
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
    <>
      {/* Flat layout: only the content scrolls; the top bar and the run console stay put. */}
      <div className="flex h-svh flex-col overflow-hidden">
        <SiteHeader
          tab={tab}
          onTab={goTab}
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
          configErrors={setup.data?.errors ?? []}
          onCheckConfig={setup.refresh}
          onFixConfig={() => openBrokenFile(setup.data?.errors ?? [])}
        />
        {/* With an application open on a wide screen, the list keeps the room left of the sheet. */}
        <main className={cn('min-h-0 flex-1 overflow-y-auto p-4 transition-[padding] lg:p-6', open && sheetPage && 'xl:pr-[44rem]')}>
          {tab !== 'settings' && <ConfigErrors errors={setup.data?.errors ?? []} onFix={() => openBrokenFile(setup.data?.errors ?? [])} />}
          {tab === 'applications' && (
            <div className="space-y-4">
              <SetupChecklist setup={setup.data} onGo={goSetup} />
              <SegmentTabs
                value={segment}
                onChange={goSegment}
                overview={overview.data}
                mailPending={mail.data?.account.connected ? mail.data.pending.length : 0}
              />
              {segment === 'sent' ? (
                <>
                  <MailBanner mail={mail.data} busy={running} onChange={refreshAll} />
                  <SentTable
                    board={board.data}
                    openId={openId}
                    onOpen={setOpenId}
                    onMove={move}
                    closedOpen={closedOpen}
                    onClosedOpen={setClosedOpen}
                    touched={touched}
                  />
                </>
              ) : (
                <JobsPage
                  segment={segment}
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
            </div>
          )}
          {tab === 'stats' && <StatsPage />}
          {tab === 'settings' && (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" className="-ml-2" onClick={() => goTab(back)}>
                <ArrowLeftIcon /> Back
              </Button>
              <SettingsPage busy={running} tab={settingsTab} onTab={setSettingsTab} file={settingsFile} onFile={setSettingsFile} />
            </div>
          )}
        </main>
        <RunConsole
          task={task.data}
          open={consoleOpen}
          onOpenChange={setConsoleOpen}
          onOpenJob={(id) => {
            goTab('applications')
            setOpenId(id)
          }}
          onChange={refreshAll}
          onError={(m) => toast.error(m)}
          refreshKey={refreshKey}
        />
      </div>
      <JobSheet
        job={sheetPage ? open : null}
        position={position}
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
            // A new job is not scored yet, so the usual segments and filters would hide it: show it under All.
            changeFilters({ status: [], platform: [], minScore: null, search: '' })
            goTab('applications')
            setView((v) => ({ ...DEFAULT_VIEW, ...v, tab: 'applications', segment: 'all' }))
            setOpenId(id)
          }
          refreshAll()
        }}
      />
    </>
  )
}
