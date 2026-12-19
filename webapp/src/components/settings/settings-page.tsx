import { FileCodeIcon, FilterIcon, GlobeIcon, KeyRoundIcon, TriangleAlertIcon, WorkflowIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { getConfig } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { cn } from '@/lib/utils'
import { AccountsSettings } from './accounts-settings'
import { PipelineSettings } from './pipeline-settings'
import { SearchSettings } from './search-settings'
import { SourcesSettings } from './sources-settings'

// The editor (CodeMirror) loads only when the Files section opens.
const FilesSettings = lazy(() => import('./files-settings').then((m) => ({ default: m.FilesSettings })))

export type SettingsTab = 'search' | 'sources' | 'pipeline' | 'files' | 'accounts'

const TABS: { id: SettingsTab; title: string; description: string; icon: React.ReactNode }[] = [
  { id: 'search', title: 'Search', description: 'What to look for, and what to leave out.', icon: <FilterIcon /> },
  { id: 'sources', title: 'Sources', description: 'Job sites, company boards and site rules.', icon: <GlobeIcon /> },
  { id: 'pipeline', title: 'Pipeline', description: 'Scoring threshold, tailoring, models and daily limits.', icon: <WorkflowIcon /> },
  { id: 'accounts', title: 'Accounts', description: 'Sign-ins jobbot uses, and the daily run.', icon: <KeyRoundIcon /> },
  { id: 'files', title: 'Files', description: 'Your profile, form answers, master CVs and writing guides.', icon: <FileCodeIcon /> },
]

// Layout after shadcn-admin's settings (MIT): a section list on the left, the section on the right.
interface Props {
  busy: boolean
  tab: SettingsTab
  onTab: (tab: SettingsTab) => void
  file: string // the file open in Files
  onFile: (name: string) => void
}

export function SettingsPage({ busy, tab, onTab: setTab, file, onFile }: Props) {
  const config = useRefreshable(getConfig)
  const view = config.data
  const current = TABS.find((t) => t.id === tab) ?? TABS[0]
  const masters = view?.files.filter((f) => f.name.startsWith('masters/')).map((f) => f.name.slice(8, -3)) ?? []

  return (
    <div className="flex flex-col gap-6 lg:flex-row lg:gap-10">
      <nav aria-label="Settings" className="-mx-1 flex gap-1 overflow-x-auto lg:mx-0 lg:w-48 lg:shrink-0 lg:flex-col">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={cn(
              'flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap hover:bg-muted [&_svg]:size-4 [&_svg]:text-muted-foreground',
              tab === t.id && 'bg-muted font-medium',
            )}
          >
            {t.icon}
            {t.title}
          </button>
        ))}
      </nav>

      <div className={cn('min-w-0 flex-1 space-y-6', tab !== 'files' && 'max-w-3xl')}>
        <div>
          <h2 className="text-lg font-semibold">{current.title}</h2>
          <p className="text-sm text-muted-foreground">{current.description}</p>
        </div>

        {view && tab !== 'accounts' && view.problems.length > 0 && (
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

        {!view && tab !== 'accounts' && (
          <div className="space-y-4">
            <Skeleton className="h-40" />
            <Skeleton className="h-32" />
          </div>
        )}
        {view && tab === 'search' && <SearchSettings values={view.settings} onSaved={config.refresh} />}
        {view && tab === 'sources' && (
          <SourcesSettings settings={view.settings} employers={view.employers} sites={view.sites} onSaved={config.refresh} />
        )}
        {view && tab === 'pipeline' && <PipelineSettings values={view.settings} masters={masters} onSaved={config.refresh} />}
        {tab === 'accounts' && <AccountsSettings busy={busy} />}
        {view && tab === 'files' && (
          <Suspense fallback={<Skeleton className="h-96" />}>
            <FilesSettings files={view.files} onSaved={config.refresh} name={file} onName={onFile} />
          </Suspense>
        )}
      </div>
    </div>
  )
}
