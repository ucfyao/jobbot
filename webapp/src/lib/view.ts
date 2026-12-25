import { type Segment, segmentOf } from '@/lib/segments'

export type Tab = 'applications' | 'stats' | 'settings'

/** What the main area shows. The segment is kept, so each tab opens where it was left. */
export interface View {
  tab: Tab
  segment: Segment // of Applications
  open: number | null // the open application
}

const TABS: Tab[] = ['applications', 'stats', 'settings']

/** A valid view from what a browser remembers, or from a typed address. Neither says which application is open. */
export const viewOf = (v: { tab?: string; segment?: string } | null): View => ({
  tab: TABS.find((t) => t === v?.tab) ?? 'applications',
  segment: segmentOf(v?.segment as Segment),
  open: null,
})

/** The address of a view: #/applications/review/12, #/stats, #/settings. */
export function hashOf({ tab, segment, open }: View): string {
  if (tab === 'applications') return `#/applications/${segment}${open === null ? '' : `/${open}`}`
  return `#/${tab}`
}

/** The view an address names, or null when it names none. */
export function viewAt(hash: string, current: View): View | null {
  const [tab, page, id] = hash.replace(/^#\//, '').split('/')
  if (!TABS.includes(tab as Tab)) return null
  if (!page || tab !== 'applications') return { ...current, tab: tab as Tab }
  const view = viewOf({ ...current, tab, segment: page })
  return { ...view, open: /^\d+$/.test(id ?? '') ? Number(id) : null }
}
