import { ArrowLeftIcon } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { addNote, deleteNote, getBoard, getJob, getJobs, getMail, getSetup, getStatus, getTask, moveLane, recordOutcome, redraft, restore, review, saveCover, saveCv, saveDescription, startRun } from '@/api/client'
import type { JobDetail as Job, Lane, Outcome, ReviewDecision, SetupId } from '@/api/types'
import { AddJobDialog } from '@/components/add-job-dialog'
import { JobDetail } from '@/components/job-detail'
import { type Filters, JobList } from '@/components/job-list'
import { MailBanner } from '@/components/mail/mail-dialog'
import { RunConsole } from '@/components/run/run-console'
import { RunDialog, type RunPane } from '@/components/run/run-dialog'
import { SegmentTabs } from '@/components/segment-tabs'
import { SentList } from '@/components/sent-list'
import { type SettingsTab, SettingsPage } from '@/components/settings/settings-page'
import { ConfigErrors, SetupChecklist } from '@/components/setup-checklist'
import { SiteHeader, type Tab } from '@/components/site-header'
import { StatsPage } from '@/components/stats-page'
import { Button } from '@/components/ui/button'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useRefreshable } from '@/hooks/useRefreshable'
import { useUnseen } from '@/hooks/useUnseen'
import { useWide } from '@/hooks/useWide'
import { errorText } from '@/lib/format'
import { liveRows } from '@/lib/live'
import { type Segment, segmentInfo, segmentOf } from '@/lib/segments'
import { sentOrder } from '@/lib/sent'
import { DEFAULT_CHOICE, type RunChoice } from '@/lib/steps'
import { mayLeave } from '@/lib/unsaved'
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
  const [open, setOpen] = useState<Job | null>(null)
  const [consoleOpen, setConsoleOpen] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [runPane, setRunPane] = useState<RunPane>('find')
  const [storedChoice, setChoice] = useLocalStorageState<RunChoice>('jobbot-run', DEFAULT_CHOICE)
  const choice = { ...DEFAULT_CHOICE, ...storedChoice }
  const [closedOpen, setClosedOpen] = useState(false) // the Sent list's Closed group
  const wide = useWide() // the list and the open application side by side, or one at a time
  const repick = useRef(false) // the filters changed: open the first application if the open one is not listed any more

  function changeFilters(change: Partial<Filters>) {
    // Any change but paging starts again from page 1 with nothing selected.
    setSaved((prev) => ({ ...DEFAULT_FILTERS, ...prev, ...change, page: change.page ?? 1 }))
    if (change.page === undefined) setSelected([])
    repick.current = true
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
  const query = {
    status: statuses,
    platform: filters.platform,
    min_score: filters.minScore,
    q,
    sort: filters.sort,
    page: filters.page,
    page_size: filters.pageSize,
  }
  const queryKey = JSON.stringify(query)
  // Each answer keeps the query it is for: the old rows stay on screen until the new ones arrive.
  const jobs = useRefreshable(async () => ({ page: await getJobs(query), key: queryKey }), [queryKey])

  const openIdRef = useRef(openId)
  openIdRef.current = openId
  const loadOpen = useCallback(async () => {
    if (openId === null) return setOpen(null)
    try {
      const job = await getJob(openId)
      if (openIdRef.current === openId) setOpen(job) // unless another one was opened meanwhile
    } catch {
      if (openIdRef.current === openId) setOpen(null)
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
      if (done?.stopping) toast.info(`${done.label} stopped`, { description: done.summary })
      else if (done?.error) toast.error(`${done.label} failed`, { description: done.error })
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

  const live = liveRows(task.data)
  const unseen = useUnseen(task.data?.run_id ?? null, live, openId)

  // The open application's place in what the segment shows, to step through it with J/K.
  const sent = segment === 'sent'
  const order = tab !== 'applications' ? [] : sent ? sentOrder(board.data, closedOpen) : (jobs.data?.page.items ?? []).map((job) => job.application_id)
  const index = openId === null ? -1 : order.indexOf(openId)
  const prevId = index > 0 ? order[index - 1] : null
  const nextId = index >= 0 && index < order.length - 1 ? order[index + 1] : null
  const listed = sent ? board.data !== null : jobs.data?.key === queryKey && q === filters.search

  // Side by side, there is always an application open: the first one until another is picked.
  useEffect(() => {
    if (!wide || !listed || tab !== 'applications') return
    if (openId === null || (repick.current && !order.includes(openId))) setOpenId(order[0] ?? null)
    repick.current = false
  }) // each render: it reads the current list, and only sets what is missing

  /** False when the user stays, to keep unsaved settings. */
  function goTab(next: Tab): boolean {
    if (next === tab) return true
    if (!mayLeave()) return false
    setOpenId(null) // the open application belongs to the view it was opened from
    if (next === 'settings') setBack(tab)
    setView((v) => ({ ...DEFAULT_VIEW, ...v, tab: next }))
    return true
  }

  function goSegment(next: Segment) {
    if (tab !== 'applications' && !mayLeave()) return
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

  function reviewOpen(decision: ReviewDecision) {
    if (open && open.application_id === openId) decide([openId], decision)
  }

  function openSettings(settings: SettingsTab, file?: string) {
    if (tab === 'settings' && !mayLeave()) return // another settings page or file replaces what is open
    setSettingsTab(settings)
    if (file) setSettingsFile(file)
    goTab('settings')
  }

  function openRun(pane: RunPane) {
    setRunPane(pane)
    setRunOpen(true)
  }

  function goSetup(id: SetupId) {
    if (id === 'profile') openSettings('profile')
    else if (id === 'masters') openSettings('profile', 'masters/')
    else if (id === 'searches' || id === 'first_run') openRun('find')
    else if (id === 'schedule') openRun('daily')
    else openSettings('integrations') // sign-ins and Gmail
  }

  // A file that does not load opens in the page that lists it: your CVs and preferences in Profile, the rest in Advanced.
  function openBrokenFile(errors: string[]) {
    const name = errors[0]?.split(':')[0] ?? ''
    if (name === 'preferences.md' || name.startsWith('masters/')) openSettings('profile', name)
    else openSettings('advanced', name || 'settings.yaml')
  }

  async function decide(ids: number[], decision: ReviewDecision) {
    // Reviewed drafts leave "To review": the next one opens, or the one before when there is none after.
    const following = [...order.slice(index + 1), ...order.slice(0, Math.max(index, 0)).reverse()].find((id) => !ids.includes(id)) ?? null
    try {
      const moved = await review(ids, decision)
      const failed = moved.filter((m) => m.error)
      const done = moved.filter((m) => !m.error).map((m) => m.application_id)
      const count = done.length > 1 ? `${done.length} ` : ''
      if (done.length && decision === 'skip')
        toast.success(`${count}skipped`.replace(/^s/, 'S'), { duration: 8000, action: { label: 'Undo', onClick: () => unskip(done) } })
      else if (done.length) toast.success(decision === 'ready' ? `${count}ready to apply`.replace(/^r/, 'R') : `${count}back in To review`.replace(/^b/, 'B'))
      for (const m of failed) toast.error(`Application ${m.application_id}`, { description: m.error })
      setSelected([])
      if (index >= 0 && moved.some((m) => m.application_id === openId && !m.error)) {
        await jobs.refresh() // first, so the list no longer offers the reviewed one
        setOpenId((current) => (current === openId ? following : current))
      }
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  async function unskip(ids: number[]) {
    const results = await Promise.allSettled(ids.map((id) => restore(id)))
    for (const result of results) if (result.status === 'rejected') toast.error(errorText(result.reason))
    await jobs.refresh()
    if (results[0].status === 'fulfilled') setOpenId(ids[0])
    refreshAll()
  }

  /** Start something for the open application and show it in the run log. */
  async function run(start: () => Promise<unknown>) {
    try {
      await start()
      setConsoleOpen(true)
      task.refresh()
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  async function editCover(id: number, text: string): Promise<boolean> {
    try {
      await saveCover(id, text)
      toast.success('Cover letter saved')
      refreshAll()
      return true
    } catch (e) {
      toast.error(errorText(e))
      return false
    }
  }

  async function describe(id: number, text: string) {
    try {
      await saveDescription(id, text)
      toast.success('Description saved', {
        description: 'It is scored on the next run.',
        action: { label: 'Score now', onClick: () => run(() => startRun(['score'], { ids: [id] })) },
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

  async function outcome(id: number, value: Outcome) {
    try {
      await recordOutcome(id, value)
      toast.success(`Recorded: ${value}`)
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  // Keys while an application is open: J/K or arrows to move, R ready, S skip, Esc back to the list on a narrow screen.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement
      if (openId === null || e.metaKey || e.ctrlKey || e.altKey) return
      if (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"]')) return
      const key = e.key.toLowerCase()
      if ((key === 'j' || key === 'arrowdown') && nextId !== null) setOpenId(nextId)
      else if ((key === 'k' || key === 'arrowup') && prevId !== null) setOpenId(prevId)
      else if (key === 'r' && open?.status === 'drafted') reviewOpen('ready')
      else if (key === 's' && open?.status === 'drafted') reviewOpen('skip')
      else if (key === 'escape' && !wide) setOpenId(null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // re-bound each render: it reads the current list and open application

  return (
    <>
      {/* Flat layout: only the content scrolls; the top bar and the run console stay put.
          In Applications the list and the open application each scroll on their own. */}
      <div className="flex h-svh flex-col overflow-hidden">
        <SiteHeader
          tab={tab}
          onTab={goTab}
          task={task.data}
          onRun={() => setRunOpen(true)}
          onShowConsole={() => setConsoleOpen(true)}
          onStopped={task.refresh}
          onAddJob={() => setAddOpen(true)}
          onError={(m) => toast.error(m)}
        />
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 lg:p-6">
          {tab !== 'settings' && <ConfigErrors errors={setup.data?.errors ?? []} onFix={() => openBrokenFile(setup.data?.errors ?? [])} />}
          {tab === 'applications' && (
            <>
              <div className={cn('shrink-0 space-y-4 pb-4', openId !== null && 'max-lg:hidden')}>
                <SetupChecklist setup={setup.data} onGo={goSetup} />
                <SegmentTabs
                  value={segment}
                  onChange={goSegment}
                  overview={overview.data}
                  mailPending={mail.data?.account.connected ? mail.data.pending.length : 0}
                />
                {sent && <MailBanner mail={mail.data} busy={running} onChange={refreshAll} />}
              </div>
              <div className="flex min-h-112 flex-1 overflow-hidden rounded-lg border">
                <section
                  aria-label="Applications list"
                  className={cn('flex w-full flex-col lg:w-88 lg:shrink-0 lg:border-r', openId !== null && 'max-lg:hidden')}
                >
                  {segment === 'sent' ? (
                    <SentList board={board.data} openId={openId} onOpen={setOpenId} closedOpen={closedOpen} onClosedOpen={setClosedOpen} live={live} unseen={unseen} />
                  ) : (
                    <JobList
                      segment={segment}
                      jobs={jobs.data?.page ?? null}
                      loading={jobs.loading}
                      filters={filters}
                      onFilters={changeFilters}
                      selected={selected}
                      onSelect={setSelected}
                      openId={openId}
                      onOpen={setOpenId}
                      onReview={decide}
                      onRunStep={(stages, ids) => {
                        setSelected([])
                        run(() => startRun(stages, { ids, dryRun: choice.dryRun }))
                      }}
                      busy={running}
                      dryRun={choice.dryRun}
                      live={live}
                      unseen={unseen}
                    />
                  )}
                </section>
                <section aria-label="Open application" className={cn('flex min-w-0 flex-1 flex-col', openId === null && 'max-lg:hidden')}>
                  <JobDetail
                    job={open}
                    stale={open !== null && open.application_id !== openId}
                    board={board.data}
                    onPrev={prevId === null ? null : () => setOpenId(prevId)}
                    onNext={nextId === null ? null : () => setOpenId(nextId)}
                    onBack={() => setOpenId(null)}
                    actions={{
                      onReview: reviewOpen,
                      onRestore: () => open && unskip([open.application_id]),
                      onApply: (dryRun) => open && run(() => startRun(['apply'], { ids: [open.application_id], dryRun })),
                      onWriteCover: () => open && run(() => startRun(['cover'], { ids: [open.application_id] })),
                      onOutcome: (value) => open && outcome(open.application_id, value),
                      onMove: (lane) => open && move(open.application_id, lane),
                    }}
                    onDescription={(text) => (open ? describe(open.application_id, text) : Promise.resolve())}
                    onAddNote={(text) => (open ? saveNote(open.application_id, text) : Promise.resolve(false))}
                    onDeleteNote={(noteId) => open && removeNote(open.application_id, noteId)}
                    onSaveCv={(text) => (open ? editCv(open.application_id, text) : Promise.resolve(false))}
                    onSaveCover={(text) => (open ? editCover(open.application_id, text) : Promise.resolve(false))}
                    onRedraft={(master, requests) => (open ? regenerate(open.application_id, master, requests) : Promise.resolve(false))}
                    busy={running}
                  />
                </section>
              </div>
            </>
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
            if (goTab('applications')) setOpenId(id)
          }}
          onChange={refreshAll}
          onError={(m) => toast.error(m)}
          refreshKey={refreshKey}
        />
      </div>
      <RunDialog
        open={runOpen}
        onOpenChange={(next) => {
          setRunOpen(next)
          setup.refresh() // the searches and the daily run count as setup steps
          overview.refresh()
        }}
        pane={runPane}
        onPane={setRunPane}
        choice={choice}
        onChoice={(change) => setChoice((prev) => ({ ...DEFAULT_CHOICE, ...prev, ...change }))}
        overview={overview.data}
        busy={running}
        configErrors={setup.data?.errors ?? []}
        onFixConfig={() => {
          setRunOpen(false)
          openBrokenFile(setup.data?.errors ?? [])
        }}
        onReview={() => {
          setRunOpen(false)
          goSegment('review')
        }}
        onStarted={() => {
          setConsoleOpen(true)
          task.refresh()
        }}
        onError={(m) => toast.error(m)}
      />
      <AddJobDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={(id) => {
          if (id !== null && goTab('applications')) {
            // A new job is not scored yet, so the usual segments and filters would hide it: show it under All.
            changeFilters({ status: [], platform: [], minScore: null, search: '' })
            setView((v) => ({ ...DEFAULT_VIEW, ...v, tab: 'applications', segment: 'all' }))
            setOpenId(id)
            repick.current = false // the new one stays open even when it is on a later page
          }
          refreshAll()
        }}
      />
    </>
  )
}
