import { PlugIcon, SearchIcon, SlidersHorizontalIcon, TriangleAlertIcon, UserIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { getConfig } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { cn } from '@/lib/utils'
import { ThemeToggle } from '@/components/theme-toggle'
import { AdvancedSettings } from './advanced-settings'
import { CONFIG_FILES, YOUR_FILES } from './file-groups'
import { IntegrationsSettings } from './integrations-settings'
import { ProfileSettings } from './profile-settings'
import { SearchSettings } from './search-settings'

// The editor (CodeMirror) loads only when a page with files opens.
const FilesSettings = lazy(() => import('./files-settings').then((m) => ({ default: m.FilesSettings })))

export type SettingsTab = 'profile' | 'search' | 'integrations' | 'advanced'

const TABS: { id: SettingsTab; title: string; description: string; icon: React.ReactNode }[] = [
  { id: 'profile', title: 'Profile', description: 'Your details, your master CVs and what you want: every CV starts here.', icon: <UserIcon /> },
  { id: 'search', title: 'Job search', description: 'What to look for, where, and what to leave out.', icon: <SearchIcon /> },
  { id: 'integrations', title: 'Integrations', description: 'Sign-ins jobbot applies with, Gmail for replies, and the daily run.', icon: <PlugIcon /> },
  { id: 'advanced', title: 'Advanced', description: 'Everything with a sensible default. Most people never change these.', icon: <SlidersHorizontalIcon /> },
]

// Tabs from before the settings were regrouped, as a browser may still remember them.
const RENAMED: Record<string, SettingsTab> = {
  you: 'profile',
  documents: 'profile',
  files: 'profile',
  jobs: 'search',
  sources: 'search',
  accounts: 'integrations',
  connections: 'integrations',
  automation: 'advanced',
  pipeline: 'advanced',
}

interface Props {
  busy: boolean
  tab: SettingsTab
  onTab: (tab: SettingsTab) => void
  file: string // the file open in Profile or Advanced
  onFile: (name: string) => void
}

export function SettingsPage({ busy, tab: asked, onTab: setTab, file, onFile }: Props) {
  const config = useRefreshable(getConfig)
  const view = config.data
  const tab = TABS.find((t) => t.id === asked)?.id ?? RENAMED[asked] ?? 'profile'
  const current = TABS.find((t) => t.id === tab) ?? TABS[0]
  const masters = view?.files.filter((f) => f.name.startsWith('masters/')).map((f) => f.name.slice(8, -3)) ?? []
  const openRaw = (name: string) => {
    onFile(name)
    setTab('advanced')
  }

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:gap-10">
      <nav aria-label="Settings" className="-mx-1 flex gap-1 overflow-x-auto lg:mx-0 lg:w-48 lg:shrink-0 lg:flex-col">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
            className={cn(
              'flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground',
              tab === t.id && 'bg-muted font-medium',
              t.id === 'advanced' && 'lg:mt-4',
            )}
          >
            {t.icon}
            {t.title}
          </button>
        ))}
        <ThemeToggle className="lg:mt-4" />
      </nav>

      <div className={cn('min-w-0 flex-1 space-y-6', tab !== 'profile' && tab !== 'advanced' && 'max-w-3xl')}>
        <div>
          <h2 className="text-lg font-semibold">{current.title}</h2>
          <p className="text-sm text-muted-foreground">{current.description}</p>
        </div>

        {view && tab !== 'integrations' && view.problems.length > 0 && (
          <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
            <TriangleAlertIcon />
            <AlertTitle>Config to look at</AlertTitle>
            <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
              <ul className="list-disc pl-4">
                {view.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {!view && tab !== 'integrations' && (
          <div className="space-y-4">
            <Skeleton className="h-40" />
            <Skeleton className="h-32" />
          </div>
        )}
        {view && tab === 'profile' && (
          <>
            <div className="max-w-3xl">
              <ProfileSettings values={view.profile} onSaved={config.refresh} onOpenFile={() => openRaw('profile.yaml')} />
            </div>
            <div className="space-y-3 pt-2">
              <div>
                <h3 className="font-semibold">Master CVs and what you want</h3>
                <p className="text-sm text-muted-foreground">
                  A master CV holds every fact a tailored CV may use. What you want steers scoring and tailoring.
                </p>
              </div>
              <Suspense fallback={<Skeleton className="h-96" />}>
                <FilesSettings files={view.files} groups={YOUR_FILES} onSaved={config.refresh} name={file} onName={onFile} />
              </Suspense>
            </div>
          </>
        )}
        {view && tab === 'search' && <SearchSettings settings={view.settings} employers={view.employers} sites={view.sites} onSaved={config.refresh} />}
        {tab === 'integrations' && <IntegrationsSettings busy={busy} />}
        {view && tab === 'advanced' && (
          <>
            <div className="max-w-3xl">
              <AdvancedSettings values={view.settings} masters={masters} onSaved={config.refresh} />
            </div>
            <div className="space-y-3 pt-2">
              <div>
                <h3 className="font-semibold">Files</h3>
                <p className="text-sm text-muted-foreground">The files behind the forms, the cover letter template and fixed answers to form questions. Every save is checked first.</p>
              </div>
              <Suspense fallback={<Skeleton className="h-96" />}>
                <FilesSettings files={view.files} groups={CONFIG_FILES} onSaved={config.refresh} name={file} onName={onFile} />
              </Suspense>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
