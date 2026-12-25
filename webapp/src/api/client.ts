import type { Account, AddJob, Added, Answer, Ask, ConfigSaved, ConfigText, ConfigView, CvImported, FieldProblem, FormFile, InterviewBoard, JobDetail, JobPage, JobQuery, Lane, MailStage, MailView, Moved, Note, Outcome, ReviewDecision, Overview, RunDetail, RunSummary, ScheduleView, SearchSuggestion, SetupView, StatesView, StatsView, TaskState, TextDraft, UsageView } from './types'

export class ApiError extends Error {
  status: number
  problems: FieldProblem[] // fields at fault, when the server says which
  needsDetails: boolean // adding a job: the link cannot be read, a title and company are needed
  ask: Ask | null // a sensitive change: send it again as confirmed once the person said yes
  constructor(status: number, message: string, problems: FieldProblem[] = [], needsDetails = false, ask: Ask | null = null) {
    super(message)
    this.ask = ask
    this.status = status
    this.problems = problems
    this.needsDetails = needsDetails
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    const detail = await res.json().catch(() => null)
    const d = detail?.detail
    if (d && typeof d === 'object' && 'errors' in d) throw new ApiError(res.status, d.message, d.errors, Boolean(d.needs_details), d.confirm ?? null)
    const message = typeof d === 'string' ? d : `${path} responded ${res.status}`
    throw new ApiError(res.status, message)
  }
  if (res.status === 204) return undefined as T // nothing to read
  return res.json() as Promise<T>
}

function post<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  return request<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export const getStatus = () => request<Overview>('/api/status')
export const getUsage = () => request<UsageView>('/api/usage')
/** Asks Codex what is used of its subscription; no model is called. */
export const refreshUsage = () => post<UsageView>('/api/usage/refresh', {})
export const getStates = () => request<StatesView>('/api/states')

export function getJobs(query: JobQuery): Promise<JobPage> {
  const qs = new URLSearchParams()
  for (const s of query.status) qs.append('status', s)
  for (const p of query.platform) qs.append('platform', p)
  if (query.min_score !== null) qs.set('min_score', String(query.min_score))
  if (query.q) qs.set('q', query.q)
  qs.set('sort', query.sort)
  qs.set('page', String(query.page))
  qs.set('page_size', String(query.page_size))
  return request<JobPage>(`/api/jobs?${qs}`)
}

export const getJob = (id: number) => request<JobDetail>(`/api/jobs/${id}`)
export const cvUrl = (id: number) => `/api/applications/${id}/cv`
export const saveCv = (id: number, text: string) => post<Moved>(`/api/applications/${id}/cv`, { text }, 'PUT')
export const saveCover = (id: number, text: string) => post<Moved>(`/api/applications/${id}/cover`, { text }, 'PUT')
/** Takes back the news recorded last: sent by hand, or a stage. */
export const undoNews = (id: number) => post<Moved>(`/api/applications/${id}/undo`, {})
export const restore = (id: number) => post<Moved>(`/api/applications/${id}/restore`, {})
/** A send without a confirmation did go. */
export const confirmSent = (id: number) => post<Moved>(`/api/applications/${id}/sent`, {})
export const redraft = (id: number, master: string, requests: string) =>
  post<TaskState>(`/api/applications/${id}/redraft`, { master: master || null, requests })
export const coverUrl = (id: number) => `/api/applications/${id}/cover`

export const review = (ids: number[], decision: ReviewDecision) =>
  post<Moved[]>('/api/review', { application_ids: ids, decision })

export const saveDescription = (id: number, text: string) => post<Moved>(`/api/jobs/${id}/description`, { text }, 'PUT')

export const getBoard = () => request<InterviewBoard>('/api/board')
export const moveLane = (id: number, lane: Lane) => post<Moved>(`/api/applications/${id}/lane`, { lane })

export const addNote = (id: number, text: string) => post<Note>(`/api/applications/${id}/notes`, { text })
export const editNote = (id: number, noteId: number, text: string) =>
  post<Note>(`/api/applications/${id}/notes/${noteId}`, { text }, 'PUT')
export const deleteNote = (id: number, noteId: number) =>
  request<void>(`/api/applications/${id}/notes/${noteId}`, { method: 'DELETE' })

export const recordOutcome = (id: number, outcome: Outcome, note = '') =>
  post<Moved>(`/api/applications/${id}/outcome`, { outcome, note })

export const getTask = () => request<TaskState | null>('/api/task')
export const getRuns = (before?: number) => request<RunSummary[]>(before ? `/api/runs?before=${before}` : '/api/runs')
export const getRun = (id: number) => request<RunDetail>(`/api/runs/${id}`)
/** Run some stages, on everything that waits for them or only on chosen applications. A dry run sends nothing.
 * Without `letters`, forms are filled with what there is: no missing cover letter is written first. */
export const startRun = (stages: string[], { ids = null, dryRun = true, letters = true }: { ids?: number[] | null; dryRun?: boolean; letters?: boolean } = {}) =>
  post<TaskState>('/api/runs', { stages, application_ids: ids, dry_run: dryRun, letters })
export const stopTask = () => post<TaskState>('/api/task/stop', {})
export const answer = (id: number, value: Answer) => post<TaskState>(`/api/decisions/${id}`, { answer: value })
export const screenshotUrl = (id: number) => `/api/decisions/${id}/screenshot`
export const tryScreenshotUrl = (applicationId: number, runId: number) => `/api/applications/${applicationId}/tries/${runId}/screenshot`

export const getStats = (days: number | null) => request<StatsView>(days ? `/api/stats?days=${days}` : '/api/stats')

export const getConfig = () => request<ConfigView>('/api/config')
export const getConfigFile = (name: string) => request<ConfigText>(`/api/config/file?name=${encodeURIComponent(name)}`)
export const saveConfigFile = (name: string, text: string, confirmed = false) => post<ConfigSaved>('/api/config/file', { name, text, confirmed }, 'PUT')
/** Takes the latest save of a file back; once more, and it is there again. */
export const undoConfigSave = (name: string, confirmed = false) => post<ConfigSaved>('/api/config/undo', { name, confirmed })
/** Only a master CV can be deleted. */
export const deleteMaster = (name: string) => request<void>(`/api/config/file?name=${encodeURIComponent(name)}`, { method: 'DELETE' })
/** Set single values by path ("gate.match_threshold"); null unsets one. The rest of the file stays as it is. */
export const saveConfigValues = (name: FormFile, values: Record<string, unknown>, confirmed = false) =>
  post<ConfigSaved>('/api/config/values', { name, values, confirmed }, 'PATCH')
/** A master CV as a PDF, printed from its saved text. */
export const masterUrl = (name: string) => `/api/cv/preview?name=${encodeURIComponent(name)}`
/** Reads a CV (a PDF, or its text) and saves nothing. One model call. */
export const importCv = (cv: File | string) =>
  request<CvImported>('/api/cv/import', { method: 'POST', headers: { 'Content-Type': typeof cv === 'string' ? 'text/plain' : 'application/pdf' }, body: cv })
/** Drafts a text from the person's CVs and searches, and saves nothing. One model call. */
export const draftText = (name: 'preferences.md' | 'cover_template.md') => post<TextDraft>('/api/config/draft', { name })
/** Suggests job titles to search for from the person's CVs, and saves nothing. One model call. */
export const suggestSearches = () => post<SearchSuggestion[]>('/api/searches/suggest', {})

export const addJob = (job: AddJob) => post<Added>('/api/jobs', job)
export const getAccounts = () => request<Account[]>('/api/accounts')
export const startLogin = (platform: string) => post<TaskState>(`/api/accounts/${platform}/login`, {})
export const getSchedule = () => request<ScheduleView>('/api/schedule')
export const installSchedule = (at: string, stages: string[]) => post<ScheduleView>('/api/schedule', { at, stages }, 'PUT')
export const removeSchedule = () => request<ScheduleView>('/api/schedule', { method: 'DELETE' })
export const getSetup = () => request<SetupView>('/api/setup')

export const getMail = () => request<MailView>('/api/mail')
export const saveMailClient = (jsonText: string) => post<MailView>('/api/mail/client', { json_text: jsonText }, 'PUT')
export const connectMail = () => post<TaskState>('/api/mail/connect', {})
export const disconnectMail = () => request<MailView>('/api/mail', { method: 'DELETE' })
export const syncMail = () => post<TaskState>('/api/mail/sync', {})
export const confirmMail = (id: number, applicationId: number, stage: MailStage) =>
  post<MailView>(`/api/mail/${id}/confirm`, { application_id: applicationId, stage })
export const dismissMail = (id: number) => post<MailView>(`/api/mail/${id}/dismiss`, {})
export const undoMail = (id: number) => post<MailView>(`/api/mail/${id}/undo`, {})
