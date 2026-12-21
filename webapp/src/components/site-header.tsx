import { BriefcaseBusinessIcon, PlusIcon, SettingsIcon } from 'lucide-react'
import type { Overview, TaskState } from '@/api/types'
import { RunMenu } from '@/components/run/run-menu'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export type Tab = 'applications' | 'stats' | 'settings'

const TABS: { id: Exclude<Tab, 'settings'>; title: string }[] = [
  { id: 'applications', title: 'Applications' },
  { id: 'stats', title: 'Stats' },
]

interface Props {
  tab: Tab
  onTab: (tab: Tab) => void
  task: TaskState | null
  overview: Overview | null
  mailConnected: boolean
  onShowConsole: () => void
  onStarted: () => void
  onAddJob: () => void
  onError: (message: string) => void
  configErrors: string[]
  onCheckConfig: () => void
  onFixConfig: () => void
}

export function SiteHeader({
  tab,
  onTab,
  task,
  overview,
  mailConnected,
  onShowConsole,
  onStarted,
  onAddJob,
  onError,
  configErrors,
  onCheckConfig,
  onFixConfig,
}: Props) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4 lg:px-6">
      <div className="flex items-center gap-2">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <BriefcaseBusinessIcon className="size-4" />
        </div>
        <span className="hidden font-semibold sm:inline">jobbot</span>
      </div>
      <nav aria-label="Pages" className="flex items-center gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => onTab(t.id)}
            className={cn(
              'cursor-pointer rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              tab === t.id && 'bg-muted font-medium text-foreground',
            )}
          >
            {t.title}
          </button>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={onAddJob} aria-label="Add job">
          <PlusIcon />
          <span className="hidden sm:inline">Add job</span>
        </Button>
        <RunMenu
          task={task}
          overview={overview}
          mailConnected={mailConnected}
          onStarted={onStarted}
          onShowConsole={onShowConsole}
          onError={onError}
          configErrors={configErrors}
          onCheckConfig={onCheckConfig}
          onFixConfig={onFixConfig}
        />
        <Button
          size="icon-sm"
          variant={tab === 'settings' ? 'secondary' : 'ghost'}
          aria-label="Settings"
          aria-pressed={tab === 'settings'}
          onClick={() => onTab('settings')}
        >
          <SettingsIcon />
        </Button>
      </div>
    </header>
  )
}
