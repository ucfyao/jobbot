import type { Answer, JobDetail, JobPage, JobQuery, Moved, Outcome, Overview, StatsView, TaskState } from './types'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    const detail = await res.json().catch(() => null)
    const message = typeof detail?.detail === 'string' ? detail.detail : `${path} responded ${res.status}`
    throw new ApiError(res.status, message)
  }
  return res.json() as Promise<T>
}

function post<T>(path: string, body: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export const getStatus = () => request<Overview>('/api/status')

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
export const coverUrl = (id: number) => `/api/applications/${id}/cover`

export const review = (ids: number[], decision: 'ready' | 'skip') =>
  post<Moved[]>('/api/review', { application_ids: ids, decision })

export const recordOutcome = (id: number, outcome: Outcome, note = '') =>
  post<Moved>(`/api/applications/${id}/outcome`, { outcome, note })

export const getTask = () => request<TaskState | null>('/api/task')
export const startRun = (stages: string[]) => post<TaskState>('/api/runs', { stages })
export const startApply = (dryRun: boolean, limit: number) =>
  post<TaskState>('/api/apply', { dry_run: dryRun, limit })
export const answer = (id: number, value: Answer) => post<TaskState>(`/api/decisions/${id}`, { answer: value })
export const screenshotUrl = (id: number) => `/api/decisions/${id}/screenshot`

export const getStats = (days: number | null) => request<StatsView>(days ? `/api/stats?days=${days}` : '/api/stats')
export const getBrief = () => request<{ text: string | null }>('/api/brief')
