import { type Segment, segmentOf } from '@/lib/segments'

export type Tab = 'applications' | 'stats' | 'settings'
export type SettingsTab = 'profile' | 'cvs' | 'integrations' | 'files'

/** What the main area shows. All three are kept, so each tab opens where it was left. */
export interface View {
  tab: Tab
  segment: Segment // of Applications
  settings: SettingsTab
}

const TABS: Tab[] = ['applications', 'stats', 'settings']
const SETTINGS: SettingsTab[] = ['profile', 'cvs', 'integrations', 'files']

/** A valid view from what a browser remembers, or from a typed address. */
export const viewOf = (v: { tab?: string; segment?: string; settings?: string } | null): View => ({
  tab: TABS.find((t) => t === v?.tab) ?? 'applications',
  segment: segmentOf(v?.segment as Segment),
  settings: SETTINGS.find((t) => t === v?.settings) ?? 'profile',
})

/** The address of a view: #/applications/review, #/stats, #/settings/profile. */
export function hashOf({ tab, segment, settings }: View): string {
  if (tab === 'applications') return `#/applications/${segment}`
  return tab === 'settings' ? `#/settings/${settings}` : `#/${tab}`
}

/** The view an address names, or null when it names none. */
export function viewAt(hash: string, current: View): View | null {
  const [tab, page] = hash.replace(/^#\//, '').split('/')
  if (!TABS.includes(tab as Tab)) return null
  if (!page || tab === 'stats') return { ...current, tab: tab as Tab }
  return viewOf({ ...current, tab, [tab === 'settings' ? 'settings' : 'segment']: page })
}
