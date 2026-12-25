import { useCallback, useEffect, useRef, useState } from 'react'
import { PlusIcon } from 'lucide-react'
import { toast } from 'sonner'
import { addNote, answer, ApiError, confirmSent, deleteNote, editNote, getBoard, getConfig, getJob, getJobs, getMail, getSetup, getStatus, getTask, moveLane, recordOutcome, redraft, restore, review, saveCover, saveCv, saveDescription, startRun, undoNews } from '@/api/client'
import type { Answer, JobDetail as Job, JobSummary, Lane, Outcome, ReviewDecision, SetupId } from '@/api/types'
import { AddJobDialog } from '@/components/add-job-dialog'
import { FilterBar } from '@/components/filter-bar'
import { JobDetail } from '@/components/job-detail'
import { JobList } from '@/components/job-list'
import { MailBanner } from '@/components/mail/mail-dialog'
import { RunButton } from '@/components/run/run-button'
import { RunConsole } from '@/components/run/run-console'
import { RunDialog, type RunPane } from '@/components/run/run-dialog'
import { SegmentTabs } from '@/components/segment-tabs'
import { fieldOf } from '@/components/settings/about-you'
import { SettingsPage } from '@/components/settings/settings-page'
import { ConfigErrors, SetupChecklist } from '@/components/setup-checklist'
import { SiteHeader } from '@/components/site-header'
import { StatsPage } from '@/components/stats-page'
import { Button } from '@/components/ui/button'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { useRefreshable } from '@/hooks/useRefreshable'
import { useUnseen } from '@/hooks/useUnseen'
import { useView } from '@/hooks/useView'
import { useWide } from '@/hooks/useWide'
import { BLOCK_OF, brokenFile } from '@/lib/config-files'
import { type Filters, sortKey } from '@/lib/filters'
import { type Handled, whereIs, withHandled } from '@/lib/handled'
import { errorText, plainSummary, sentence } from '@/lib/format'
import { PAGE_X } from '@/lib/layout'
import { liveRows } from '@/lib/live'
import { countOf, type Segment, segmentInfo } from '@/lib/segments'
import { ConfirmDialog } from '@/lib/confirm'
import { ROUNDS } from '@/lib/sent'
import { DEFAULT_CHOICE, type RunChoice } from '@/lib/steps'
import { cn } from '@/lib/utils'
import { leave } from '@/lib/unsaved'
import { viewAt } from '@/lib/view'
import { STATES } from '@/lib/states'
import type { TabId } from '@/lib/workbench'

const DEFAULT_FILTERS: Filters = { status: [], platform: [], minScore: null, search: '', sort: 'score', sentSort: 'progress', page: 1, pageSize: 50 }

export default function App() {
  const [saved, setSaved] = useLocalStorageState<Filters>('jobbot-filters', DEFAULT_FILTERS)
  const filters = { ...DEFAULT_FILTERS, ...saved }
  const [q, setQ] = useState(filters.search)
  const [selected, setSelected] = useState<number[]>([])
  const [addOpen, setAddOpen] = useState(false)
  const [open, setOpen] = useState<Job | null>(null)
  const [consoleOpen, setConsoleOpen] = useState(false)
  const [runOpen, setRunOpen] = useState(false)
  const [runPane, setRunPane] = useState<RunPane>('find')
  const [settingsAt, setSettingsAt] = useState<{ id: string } | null>(null) // the field or block of Settings to go to
  const [discards, setDiscards] = useState(0) // counted, as Settings starts again from the files after each
  const [storedChoice, setChoice] = useLocalStorageState<RunChoice>('jobbot-run', DEFAULT_CHOICE)
  const choice = { ...DEFAULT_CHOICE, ...storedChoice }
  const wide = useWide() // the list and the open application side by side, or one at a time
  const repick = useRef(false) // the filters changed: open the first application if the open one is not listed any more

  const [handled, setHandled] = useState<Handled[]>([]) // dealt with in this list since it was opened

  const [view, go] = useView((next, previous) => {
    if (next.segment === previous.segment) return
    setHandled([])
    setSelected([])
    setPart('job')
    setSaved((prev) => ({ ...DEFAULT_FILTERS, ...prev, page: 1 }))
  })
  const { tab, segment, open: openId } = view
  const [landing, setLanding] = useState(() => viewAt(location.hash, view) === null && view.tab === 'applications') // opened without saying where
  const [part, setPart] = useState<TabId>('job') // the tab of the open application: kept while stepping through them
  const [partFor, setPartFor] = useState<number | null>(null) // the application it was picked in by hand

  /** Opens an application in the list. Only on a phone is that a step the browser's Back returns from. */
  function setOpenId(id: number | null) {
    const step = !wide && openId === null && id !== null
    go({ open: id }, !step)
  }
  function showPart(next: TabId) {
    setPart(next)
    setPartFor(openId)
  }

  const main = useRef<HTMLElement>(null)
  useEffect(() => {
    main.current?.scrollTo(0, 0) // another page starts at its top. Not returned: newer browsers give a promise, which React would call
    if (tab !== 'settings') setSettingsAt(null) // the next visit starts at its top
  }, [tab, view.settings])

  function changeFilters(change: Partial<Filters>) {
    // Any change but paging starts again from page 1 with nothing selected.
    setSaved((prev) => ({ ...DEFAULT_FILTERS, ...prev, ...change, page: change.page ?? 1 }))
    if (change.page === undefined) setSelected([])
    setHandled([])
    seen.current = null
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
  const config = useRefreshable(getConfig)
  const task = useRefreshable(getTask)

  // Opened afresh, it starts at the first list with something in it. A reload or a link stays where it says.
  useEffect(() => {
    if (!landing || !overview.data) return
    setLanding(false)
    const first = (['review', 'ready', 'sent'] as const).find((id) => countOf(overview.data, id))
    if (openId === null && first) go({ segment: first }, true)
  }, [landing, overview.data]) // eslint-disable-line react-hooks/exhaustive-deps -- once, when the counts are known
  // All lists what the Status filter picks; every other segment lists its own statuses.
  const statuses = segment === 'all' ? filters.status : segmentInfo(segment).statuses
  const query = {
    status: statuses,
    platform: filters.platform,
    min_score: filters.minScore,
    q,
    sort: filters[sortKey(segment)],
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
    } catch (e) {
      if (openIdRef.current !== openId) return
      setOpen(null)
      if (e instanceof ApiError && e.status === 404) go({ open: null }, true) // an old address
    }
  }, [openId, go])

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

  // Started from an application's own buttons: its page says so at once, before the run reports on it.
  const [starting, setStarting] = useState<{ id: number; stage: string; before: number | null } | null>(null)
  const runId = task.data?.run_id ?? null
  useEffect(() => {
    if (!running) setStarting((current) => (current && current.before !== runId ? null : current))
  }, [running, runId])

  const [wasRunning, setWasRunning] = useState(false)
  useEffect(() => {
    if (wasRunning && !running) {
      refreshAll()
      const done = task.data
      if (done?.stopping) toast.info(`${done.label} stopped`, { description: done.summary })
      else if (done?.error) toast.error(`${done.label} failed`, { description: done.error })
      else if (done && starting?.id !== openId) // else the open application shows how it went
        toast.success(`${sentence(done.label)} finished`, { description: plainSummary(done.summary) || done.events.filter((e) => e.kind !== 'start').at(-1)?.text })
    }
    setWasRunning(running)
  }, [running]) // eslint-disable-line react-hooks/exhaustive-deps

  // A filled form waits to be sent: it is checked in its application, not in the run log.
  const sendCard = task.data?.running ? (task.data.decisions.find((d) => d.kind === 'send') ?? null) : null
  const checkId = sendCard && (task.data?.current?.application_id ?? null)
  const check = checkId === null ? null : sendCard
  const [sent, setSent] = useState<{ run: number | null; decision: number; id: number } | null>(null) // answered with Send, the outcome is not known yet
  const sendingId = running && sent !== null && sent.run === task.data?.run_id && (!check || check.id === sent.decision) ? sent.id : null

  function openCheck() {
    if (checkId === null) return
    const showForm = () => {
      setPart('form')
      setPartFor(checkId)
    }
    if (openId === checkId) showForm()
    else go({ tab: 'applications', segment: 'ready', open: checkId }, false, showForm)
  }

  const openCheckRef = useRef(openCheck)
  openCheckRef.current = openCheck

  const checkKey = check ? `${task.data?.run_id}-${check.id}` : null
  const company = task.data?.current?.label
  useEffect(() => {
    if (checkKey === null) return
    const typing = document.activeElement?.closest('input, textarea')
    if (tab === 'applications' && openId === checkId && !typing) openCheck()
    else toast.info(`${company}: the form is filled in`, { id: 'check', duration: Infinity, action: { label: 'Check and send', onClick: () => openCheckRef.current() } })
    return () => void toast.dismiss('check')
  }, [checkKey]) // eslint-disable-line react-hooks/exhaustive-deps -- once for each filled form
  useEffect(() => {
    if (part === 'form' && openId === checkId) toast.dismiss('check')
  }, [part, openId, checkId])

  async function answerCheck(value: Answer) {
    if (!check || checkId === null) return
    if (value === 'send') setSent({ run: task.data?.run_id ?? null, decision: check.id, id: checkId })
    try {
      await answer(check.id, value)
    } catch (e) {
      setSent(null)
      toast.error(errorText(e))
    }
    task.refresh()
  }

  const others = waiting - (check ? 1 : 0)
  useEffect(() => {
    if (others) setConsoleOpen(true)
  }, [others])

  useEffect(() => {
    if (overview.error) toast.error('Cannot reach jobbot serve', { id: 'connection', description: overview.error.message })
    else toast.dismiss('connection')
  }, [overview.error])

  const live = liveRows(task.data)
  function stageOf(id: number): string | null {
    const row = live.get(id)
    if (row) return row.busy ? row.event.stage : null
    return starting?.id === id ? starting.stage : null
  }
  const unseen = useUnseen(task.data?.run_id ?? null, live, openId)

  // The open application's place in what the segment shows, to step through it with J/K.
  const onSent = segment === 'sent'
  const rows = withHandled(jobs.data?.page.items ?? [], handled)
  const order = tab !== 'applications' ? [] : rows.map((job) => job.application_id)
  const index = openId === null ? -1 : order.indexOf(openId)
  const prevId = index > 0 ? order[index - 1] : null
  // One that has left the list steps to its start.
  const nextId = index < order.length - 1 ? order[index + 1] : null
  const listed = jobs.data?.key === queryKey && q === filters.search

  /** Keeps their rows in the list, marked with where they went. */
  function keep(ids: number[], said: string, undo?: (id: number) => void) {
    if (onSent || segment === 'all') return // there they stay by themselves
    const now = rows.flatMap((job, at) => (ids.includes(job.application_id) ? [{ job, at, said, undo: undo && (() => undo(job.application_id)) }] : []))
    setHandled((before) => [...before.filter((h) => !ids.includes(h.job.application_id)), ...now])
  }
  const release = (ids: number[]) => setHandled((before) => before.filter((h) => !ids.includes(h.job.application_id)))

  // The open one can leave the list by itself too: sent, or stuck at its form.
  const seen = useRef<{ segment: string; job: JobSummary; at: number } | null>(null)
  useEffect(() => {
    if (!listed || onSent || segment === 'all') return
    const at = order.indexOf(openId ?? -1)
    if (at >= 0) seen.current = { segment, job: rows[at], at }
    else if (seen.current?.segment === segment && seen.current.job.application_id === openId && open?.application_id === openId && !segmentInfo(segment).statuses.includes(open.status)) {
      const { job, at } = seen.current
      setHandled((before) => [...before, { job, at, said: whereIs(open.status) }])
    }
  }) // each render: it compares the list with the open one, and only adds what is missing

  // Side by side, there is always an application open: the first one until another is picked.
  useEffect(() => {
    if (!wide || !listed || landing || tab !== 'applications') return
    if (openId === null || (repick.current && !order.includes(openId))) setOpenId(order[0] ?? null)
    repick.current = false
  }) // each render: it reads the current list, and only sets what is missing

  function goSegment(next: Segment) {
    go({ tab: 'applications', segment: next, open: null })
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

  /** Records news about an application, and offers to take it back. */
  async function record(id: number, said: string, save: () => Promise<unknown>, takeBack: () => Promise<unknown>) {
    // Sent by hand: it leaves this list, so the next one opens. News on a sent one leaves it open.
    const following = !onSent && segment !== 'all' ? followingOf([id]) : null
    try {
      await save()
    } catch (e) {
      toast.error(errorText(e))
      return refreshAll()
    }
    const undo = async () => {
      release([id])
      try {
        await takeBack()
        await jobs.refresh()
        if (!onSent) openRef.current(id)
      } catch (e) {
        toast.error(errorText(e))
      }
      refreshAll()
    }
    keep([id], whereIs('submitted'), undo)
    if (!wide || onSent || segment === 'all') toast.success(said, { duration: 8000, action: { label: 'Undo', onClick: undo } })
    if (following !== null) {
      await jobs.refresh()
      setOpenId(following)
    }
    refreshAll()
  }

  /** The same news for several sent applications, taken back together. */
  async function recordMany(ids: number[], value: 'replied' | 'rejected') {
    const each = async (list: number[], save: (id: number) => Promise<unknown>) => {
      const results = await Promise.allSettled(list.map(save))
      for (const result of results) if (result.status === 'rejected') toast.error(errorText(result.reason))
      refreshAll()
      return list.filter((_, i) => results[i].status === 'fulfilled')
    }
    const done = await each(ids, (id) => recordOutcome(id, value))
    setSelected([])
    if (done.length) toast.success(done.length > 1 ? `${done.length} recorded: ${value}` : `Recorded: ${value}`, { duration: 8000, action: { label: 'Undo', onClick: () => each(done, undoNews) } })
  }

  function move(id: number, lane: Lane, from: Lane) {
    const title = board.data?.lanes.find((l) => l.id === lane)?.title ?? lane
    const betweenRounds = ROUNDS.includes(from) && ROUNDS.includes(lane) // no change of status, so there is nothing to undo but the round
    record(id, `Moved to ${title}`, () => moveLane(id, lane), () => (betweenRounds ? moveLane(id, from) : undoNews(id)))
  }

  function reviewOpen(decision: ReviewDecision) {
    if (!open || open.application_id !== openId) return
    if (decision === 'rescue') rescue(openId)
    else decide([openId], decision)
  }

  /** Settings → About you, at a field or a block. */
  function openSettings(id: string | null = null) {
    go({ tab: 'settings', settings: 'profile' }, false, () => setSettingsAt(id === null ? null : { id }))
  }

  function openRun(pane: RunPane = runPane) {
    leave((discarded) => {
      if (discarded) setDiscards((n) => n + 1)
      setRunPane(pane)
      setRunOpen(true)
      setup.refresh() // what is still missing, as of now: it may have been filled in a moment ago
    })
  }

  function goSetup(id: SetupId) {
    if (id === 'profile' || id === 'masters') openSettings() // the top, where what is still needed is listed
    else if (id === 'preferences') openSettings('p-wants')
    else if (id === 'answers') openSettings(BLOCK_OF['answers.yaml'])
    else if (id === 'searches' || id === 'first_run') openRun('find')
    else if (id === 'schedule') openRun('daily')
    else go({ tab: 'settings', settings: 'integrations' })
  }

  /** To the block that shows the first file that does not load, as text. */
  function openBrokenFile(errors: string[]) {
    const file = brokenFile(errors)
    if (file) openSettings(BLOCK_OF[file])
  }

  /** What opens when these leave the list: the next one, or the one before when there is none after. */
  function followingOf(ids: number[]): number | null {
    const gone = [...ids, ...rows.map((job) => job.application_id).filter((id) => !jobs.data?.page.items.some((job) => job.application_id === id))]
    return [...order.slice(index + 1), ...order.slice(0, Math.max(index, 0)).reverse()].find((id) => !gone.includes(id)) ?? null
  }
  const openRef = useRef(setOpenId)
  openRef.current = setOpenId

  /** A CV for one that is not a match: its page shows it being made, then the CV. */
  async function rescue(id: number) {
    setStarting({ id, stage: 'draft', before: runId })
    try {
      const [moved] = await review([id], 'rescue')
      if (moved.error) throw new Error(moved.error)
      toast.success(running ? 'jobbot makes a CV for it after the current run' : 'jobbot makes a CV for it now', { description: 'Then it is under Matched, for you to check.' })
    } catch (e) {
      setStarting(null)
      toast.error(errorText(e))
    }
    if (running) setStarting(null)
    refreshAll()
  }

  async function decide(ids: number[], decision: ReviewDecision) {
    const following = followingOf(ids)
    const drafted = ids.every((id) => (id === open?.application_id ? open : jobs.data?.page.items.find((job) => job.application_id === id))?.status === 'drafted')
    try {
      const moved = await review(ids, decision)
      const failed = moved.filter((m) => m.error)
      const done = moved.filter((m) => !m.error).map((m) => m.application_id)
      const what = (said: string) => (done.length > 1 ? `${done.length} ${said}` : said.replace(/^./, (c) => c.toUpperCase()))
      // One row says it itself, where the person is looking.
      const stays = segment !== 'all' && decision !== 'skip' && segmentInfo(segment).statuses.includes(decision === 'ready' ? 'ready' : 'drafted') // tried again: it does not leave this list
      const quiet = !stays && wide && done.length === 1 && segment !== 'all' && order.includes(done[0])
      if (stays) release(done)
      else if (decision === 'skip') keep(done, whereIs('skipped'), (id) => unskip([id]))
      else keep(done, whereIs(decision === 'ready' ? 'ready' : 'drafted'), decision === 'ready' && drafted ? (id) => unapply([id]) : undefined)
      if (quiet) {
        // no message
      } else if (done.length && decision === 'skip')
        toast.success(what('skipped'), { duration: 8000, action: { label: 'Undo', onClick: () => unskip(done) } })
      else if (done.length && decision === 'ready')
        toast.success(what(stays ? 'jobbot can try it again' : 'moved to Applying'), {
          description: letters && !stays ? `jobbot writes the cover letter${done.length > 1 ? 's' : ''} ${running ? 'after the current run' : 'now'}.` : undefined,
          duration: 8000,
          action: drafted ? { label: 'Undo', onClick: () => unapply(done) } : undefined, // back to review: right only for those that came from there
        })
      else if (done.length && decision === 'not_sent') toast.success(what('back in Applying'), { description: 'Nothing is sent until you fill in the form again.' })
      else if (done.length)
        toast.success(what(`back in ${whereIs(STATES.lists.new[0])}`), {
          duration: 8000,
          action: { label: 'Undo', onClick: () => takeBack(done) },
        })
      for (const m of failed) toast.error(`Application ${m.application_id}`, { description: m.error })
      setSelected([])
      if (!stays && index >= 0 && moved.some((m) => m.application_id === openId && !m.error)) {
        await jobs.refresh() // first, so the list no longer offers the reviewed one
        if (openIdRef.current === openId && (following !== null || !wide)) setOpenId(following) // after the last one it stays open: its next step is there
      }
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  /** Takes back the latest change of each: what the server allows (state.undo_target). */
  async function takeBack(ids: number[]) {
    release(ids)
    const results = await Promise.allSettled(ids.map((id) => undoNews(id)))
    for (const result of results) if (result.status === 'rejected') toast.error(errorText(result.reason))
    await jobs.refresh()
    refreshAll()
  }

  /** A send without a confirmation did go: the person found its email. */
  async function confirmOpen(id: number) {
    try {
      await confirmSent(id)
      toast.success('Marked as sent')
    } catch (e) {
      toast.error(errorText(e))
    }
    await jobs.refresh()
    refreshAll()
  }

  async function unskip(ids: number[]) {
    release(ids)
    const results = await Promise.allSettled(ids.map((id) => restore(id)))
    for (const result of results) if (result.status === 'rejected') toast.error(errorText(result.reason))
    const done = results.filter((result) => result.status === 'fulfilled').length
    if (done > 1) toast.success(`${done} back where they were before the skip`)
    setSelected([])
    await jobs.refresh()
    if (results[0].status === 'fulfilled') openRef.current(ids[0])
    refreshAll()
  }

  async function unapply(ids: number[]) {
    release(ids)
    try {
      const failed = (await review(ids, 'draft')).find((m) => m.error)
      if (failed) toast.error(failed.error)
      await jobs.refresh()
      if (!failed) openRef.current(ids[0])
    } catch (e) {
      toast.error(errorText(e))
    }
    refreshAll()
  }

  /** Start something, and show it in the run log unless the open application shows how it goes. */
  async function run(start: () => Promise<unknown>, on?: { id: number; stage: string }) {
    if (on) setStarting({ ...on, before: runId })
    try {
      await start()
      if (!on) setConsoleOpen(true)
      task.refresh()
    } catch (e) {
      setStarting(null)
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

  async function saveNote(id: number, text: string, noteId?: number): Promise<boolean> {
    try {
      await (noteId === undefined ? addNote(id, text) : editNote(id, noteId, text))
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

  function outcome(id: number, value: Outcome) {
    record(id, value === 'submitted' ? 'Recorded as applied' : `Recorded: ${value}`, () => recordOutcome(id, value), () => undoNews(id))
  }

  const settings = config.data?.settings
  const letters = settings?.draft.cover_on_ready ?? false
  const submit = settings?.submit
  const sendsItself = Boolean(submit?.auto_submit && (open?.score ?? 0) >= submit.auto_min_score && !open?.risk_flags.length)

  // Keys while an application is open: J/K or up and down to move, left and right through its tabs, Space to read on,
  // R to apply, S to skip, Esc back to the list on a narrow screen.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement
      if (openId === null || e.metaKey || e.ctrlKey || e.altKey) return
      if (target.closest('input, textarea, select, [contenteditable="true"], [role="menu"], [role="listbox"], [role="dialog"]')) return
      const key = e.key.toLowerCase()
      const tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')]
      const beside = tabs[tabs.findIndex((t) => t.ariaSelected === 'true') + (key === 'arrowright' ? 1 : -1)]
      const pane = document.querySelector('[data-scroll]')
      if ((key === 'j' || key === 'arrowdown') && nextId !== null) setOpenId(nextId)
      else if ((key === 'k' || key === 'arrowup') && prevId !== null) setOpenId(prevId)
      else if (key === 'r' && open?.decisions.includes('ready')) reviewOpen('ready')
      else if (key === 's' && open?.status === 'drafted' && open.decisions.includes('skip')) reviewOpen('skip')
      else if ((key === 'arrowright' || key === 'arrowleft') && beside) beside.click()
      else if (key === ' ' && pane && !target.closest('a, button:not([aria-current="true"]), [role="checkbox"]')) pane.scrollBy({ top: pane.clientHeight * (e.shiftKey ? -0.85 : 0.85) })
      else if (key === 'escape' && !wide) setOpenId(null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }) // re-bound each render: it reads the current list and open application

  // Run is in the row above the list. A run in progress must stay in reach to be stopped, so away from that row,
  // or where the row is too narrow for it, it shows in the top bar.
  const runInRow = tab === 'applications' && wide
  const runButton = (
    <RunButton
      task={task.data}
      onOpen={() => openRun()}
      onShowConsole={() => (check ? openCheck() : setConsoleOpen(true))}
      onStopped={task.refresh}
      onError={(m) => toast.error(m)}
    />
  )

  return (
    <>
      {/* Flat layout: only the content scrolls; the top bar and the run console stay put.
          In Applications the list and the open application each scroll on their own. */}
      <div className="flex h-svh flex-col overflow-hidden">
        <SiteHeader view={view} onGo={go}>
          {running && !runInRow && runButton}
        </SiteHeader>
        <main ref={main} className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto py-4 lg:py-6', PAGE_X)}>
          {tab !== 'settings' && <ConfigErrors errors={setup.data?.errors ?? []} onFix={() => openBrokenFile(setup.data?.errors ?? [])} />}
          {tab === 'applications' && (
            <>
              <div className={cn('shrink-0 space-y-4 pb-4', openId !== null && 'max-lg:hidden')}>
                <SetupChecklist setup={setup.data} onGo={goSetup} />
                <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
                  <SegmentTabs
                    value={segment}
                    onChange={goSegment}
                    overview={overview.data}
                    mailPending={mail.data?.account.connected ? mail.data.pending.length : 0}
                  />
                  <div className="flex min-w-0 flex-1 gap-2">
                    <FilterBar segment={segment} filters={filters} onFilters={changeFilters} />
                    <Button variant="outline" className="ml-auto pointer-coarse:h-11 pointer-coarse:min-w-11" onClick={() => setAddOpen(true)} aria-label="Add job">
                      <PlusIcon />
                      <span className="hidden sm:inline">Add job</span>
                    </Button>
                    {(!running || runInRow) && runButton}
                  </div>
                </div>
                {onSent && <MailBanner mail={mail.data} busy={running} onChange={refreshAll} />}
              </div>
              <div className="flex min-h-112 flex-1 overflow-hidden rounded-lg border">
                <section
                  aria-label="Applications list"
                  className={cn('flex w-full flex-col lg:w-88 lg:shrink-0 lg:border-r 2xl:w-104', openId !== null && 'max-lg:hidden')}
                >
                  <JobList
                    segment={segment}
                    jobs={jobs.data?.page ?? null}
                    rows={rows}
                    handled={handled}
                    count={countOf(overview.data, segment)}
                    loading={jobs.loading}
                    filters={filters}
                    onFilters={changeFilters}
                    selected={selected}
                    onSelect={setSelected}
                    openId={openId}
                    onOpen={setOpenId}
                    onReview={decide}
                    onRestore={unskip}
                    onNews={recordMany}
                    onRunStep={(stages, ids) => {
                      setSelected([])
                      run(() => startRun(stages, { ids, dryRun: choice.dryRun }))
                    }}
                    busy={running}
                    dryRun={choice.dryRun}
                    live={live}
                    unseen={unseen}
                    skippedCount={overview.data?.by_status.skipped ?? 0}
                    refreshKey={refreshKey}
                    board={board.data}
                  />
                </section>
                <section aria-label="Open application" className={cn('flex min-w-0 flex-1 flex-col', openId === null && 'max-lg:hidden')}>
                  <JobDetail
                    job={open}
                    stale={open !== null && open.application_id !== openId}
                    showStatus={segment === 'all'}
                    wide={wide}
                    now={{
                      stage: open && stageOf(open.application_id),
                      check: open?.application_id === checkId ? check : null,
                      sending: open !== null && open.application_id === sendingId && open.filling,
                      sendsItself,
                    }}
                    tab={part}
                    onTab={showPart}
                    typing={partFor === openId}
                    onAnswer={answerCheck}
                    board={board.data}
                    onPrev={prevId === null ? null : () => setOpenId(prevId)}
                    onNext={nextId === null ? null : () => setOpenId(nextId)}
                    onBack={() => setOpenId(null)}
                    actions={{
                      onReview: reviewOpen,
                      onRestore: () => open && unskip([open.application_id]),
                      onApply: (dryRun) => {
                        if (!open) return
                        showPart('form')
                        run(() => startRun(['apply'], { ids: [open.application_id], dryRun }), { id: open.application_id, stage: 'apply' })
                      },
                      onWriteCover: () => open && run(() => startRun(['cover'], { ids: [open.application_id] }), { id: open.application_id, stage: 'cover' }),
                      onOutcome: (value) => open && outcome(open.application_id, value),
                      onMove: (lane, from) => open && move(open.application_id, lane, from),
                      onConfirmSent: () => open && confirmOpen(open.application_id),
                    }}
                    onDescription={(text) => (open ? describe(open.application_id, text) : Promise.resolve())}
                    onAddNote={(text) => (open ? saveNote(open.application_id, text) : Promise.resolve(false))}
                    onEditNote={(noteId, text) => (open ? saveNote(open.application_id, text, noteId) : Promise.resolve(false))}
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
            <SettingsPage
              key={discards}
              busy={running}
              view={view}
              onGo={(change) => go(change, false, () => setSettingsAt(null))}
              missing={setup.data?.missing ?? []}
              at={settingsAt}
              runOpen={runOpen}
              onSaved={() => {
                setup.refresh()
                config.refresh()
              }}
              onRun={() => openRun('find')}
            />
          )}
        </main>
        <RunConsole
          task={task.data}
          open={consoleOpen}
          onOpenChange={setConsoleOpen}
          onOpenJob={(id) => {
            go({ tab: 'applications', open: id })
          }}
          check={check}
          onCheck={openCheck}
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
          config.refresh()
        }}
        pane={runPane}
        onPane={setRunPane}
        choice={choice}
        onChoice={(change) => setChoice((prev) => ({ ...DEFAULT_CHOICE, ...prev, ...change }))}
        overview={overview.data}
        busy={running}
        configErrors={setup.data?.errors ?? []}
        missing={setup.data?.missing ?? []}
        stageNeeds={setup.data?.stage_needs ?? {}}
        onConfigSaved={() => setup.refresh()}
        onFill={(item) => {
          if (item.where.startsWith('Run')) return setRunPane('find') // filled in here, in Find jobs
          setRunOpen(false)
          openSettings(fieldOf(item.key))
        }}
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
      <ConfirmDialog />
      <AddJobDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAdded={(id) => {
          if (id !== null)
            go({ tab: 'applications', segment: 'all', open: id }, false, () => {
              // A new job is not scored yet, so the usual segments and filters would hide it: show it under All.
              changeFilters({ status: [], platform: [], minScore: null, search: '' })
              repick.current = false // the new one stays open even when it is on a later page
            })
          refreshAll()
        }}
      />
    </>
  )
}
