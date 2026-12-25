import { FileCogIcon, FileTextIcon, PlugIcon, RefreshCwIcon, TriangleAlertIcon, UserIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { getConfig } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { cn } from '@/lib/utils'
import { hashOf, type SettingsTab, type View } from '@/lib/view'
import { PageLink } from '@/components/page-link'
import { ThemeToggle } from '@/components/theme-toggle'
import { CONFIG_FILES, YOUR_FILES } from './file-groups'
import { IntegrationsSettings } from './integrations-settings'
import { ProfileSettings } from './profile-settings'

// The editor (CodeMirror) loads only when a page with files opens. A tab opened before an update asks for a
// file the update removed: say so, as a failed load would otherwise take the whole page down.
const FilesSettings = lazy(() =>
  import('./files-settings').then(
    (m) => ({ default: m.FilesSettings }),
    () => ({ default: Outdated }),
  ),
)

function Outdated() {
  return (
    <Alert>
      <RefreshCwIcon />
      <AlertTitle>The editor did not load</AlertTitle>
      <AlertDescription>
        <p>jobbot was probably updated after you opened this page. Reload to get the new version.</p>
        <Button size="sm" className="mt-2" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </AlertDescription>
    </Alert>
  )
}

const TABS: { id: SettingsTab; title: string; description: string; icon: React.ReactNode }[] = [
  { id: 'profile', title: 'Profile', description: 'Your details, work rights and skills: every CV and application form uses them.', icon: <UserIcon /> },
  {
    id: 'cvs',
    title: 'CVs & preferences',
    description: 'A master CV holds every fact a tailored CV may use. What you want steers scoring and tailoring.',
    icon: <FileTextIcon />,
  },
  { id: 'integrations', title: 'Integrations', description: 'Sign-ins jobbot applies with, and Gmail for replies.', icon: <PlugIcon /> },
  {
    id: 'files',
    title: 'Config files',
    description: 'The files behind the forms, the cover letter template and fixed answers to form questions. Every save is checked first.',
    icon: <FileCogIcon />,
  },
]

interface Props {
  busy: boolean
  view: View
  onGo: (change: Partial<View>) => void
  file: string // the file open in CVs & preferences or Config files
  onFile: (name: string) => void
  onOpenFile: (name: string) => void // opens a file in Config files
  onSaved: () => void // a saved file may finish a setup step
}

export function SettingsPage({ busy, view, onGo, file, onFile, onOpenFile, onSaved }: Props) {
  const config = useRefreshable(getConfig)
  const saved = () => {
    config.refresh()
    onSaved()
  }
  const data = config.data
  const tab = view.settings
  const current = TABS.find((t) => t.id === tab) ?? TABS[0]
  const groups = tab === 'cvs' ? YOUR_FILES : tab === 'files' ? CONFIG_FILES : null

  return (
    <div className="flex w-full flex-col gap-6 lg:flex-row lg:gap-10">
      {/* On a narrow screen the pages come first and the theme last. */}
      <div className="contents lg:sticky lg:top-0 lg:block lg:w-48 lg:shrink-0 lg:self-start">
        <nav aria-label="Settings" className="-mx-1 flex flex-wrap gap-1 lg:mx-0 lg:flex-col">
          {TABS.map((t) => (
            <PageLink
              key={t.id}
              href={hashOf({ ...view, tab: 'settings', settings: t.id })}
              aria-current={tab === t.id ? 'page' : undefined}
              onGo={() => onGo({ settings: t.id })}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&_svg]:size-4 [&_svg]:text-muted-foreground',
                tab === t.id && 'bg-foreground/8 font-medium hover:bg-foreground/8 [&_svg]:text-foreground',
              )}
            >
              {t.icon}
              {t.title}
            </PageLink>
          ))}
        </nav>
        <ThemeToggle className="order-last border-t pt-4 lg:mt-6" />
      </div>

      <div className={cn('min-w-0 flex-1 space-y-6', !groups && 'lg:max-w-4xl')}>
        <div>
          <h1 className="text-lg font-semibold">{current.title}</h1>
          <p className="text-sm text-muted-foreground">{current.description}</p>
        </div>

        {data && tab !== 'integrations' && data.problems.length > 0 && (
          <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
            <TriangleAlertIcon />
            <AlertTitle>Config to look at</AlertTitle>
            <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
              <ul className="list-disc pl-4">
                {data.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        {!data && tab !== 'integrations' && (
          <div className="space-y-4">
            <Skeleton className="h-40" />
            <Skeleton className="h-32" />
          </div>
        )}
        {data && tab === 'profile' && <ProfileSettings values={data.profile} answers={data.answers} onSaved={saved} onOpenFile={() => onOpenFile('profile.yaml')} />}
        {tab === 'integrations' && <IntegrationsSettings busy={busy} />}
        {data && groups && (
          <Suspense fallback={<Skeleton className="h-96" />}>
            <FilesSettings key={tab} files={data.files} groups={groups} onSaved={saved} name={file} onName={onFile} />
          </Suspense>
        )}
      </div>
    </div>
  )
}
