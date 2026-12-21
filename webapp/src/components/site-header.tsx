import { BriefcaseBusinessIcon, PlusIcon, SettingsIcon } from 'lucide-react'
import type { TaskState } from '@/api/types'
import { RunButton } from '@/components/run/run-button'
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
  onRun: () => void
  onShowConsole: () => void
  onStopped: () => void
  onAddJob: () => void
  onError: (message: string) => void
}

export function SiteHeader({ tab, onTab, task, onRun, onShowConsole, onStopped, onAddJob, onError }: Props) {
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
        <RunButton task={task} onOpen={onRun} onShowConsole={onShowConsole} onStopped={onStopped} onError={onError} />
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
