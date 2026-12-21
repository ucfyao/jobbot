import { BriefcaseBusinessIcon, PlusIcon } from 'lucide-react'
import type { TaskState } from '@/api/types'
import { PageLink } from '@/components/page-link'
import { RunButton } from '@/components/run/run-button'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { hashOf, type Tab, type View } from '@/lib/view'

const TABS: { id: Tab; title: string }[] = [
  { id: 'applications', title: 'Applications' },
  { id: 'stats', title: 'Stats' },
  { id: 'settings', title: 'Settings' },
]

interface Props {
  view: View
  onGo: (change: Partial<View>) => void
  task: TaskState | null
  onRun: () => void
  onShowConsole: () => void
  onStopped: () => void
  onAddJob: () => void
  onError: (message: string) => void
}

export function SiteHeader({ view, onGo, task, onRun, onShowConsole, onStopped, onAddJob, onError }: Props) {
  const { tab } = view
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4 sm:gap-3 lg:px-6">
      <div className="flex items-center gap-2 max-sm:hidden">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <BriefcaseBusinessIcon className="size-4" />
        </div>
        <span className="font-semibold">jobbot</span>
      </div>
      <nav aria-label="Pages" className="flex items-center gap-1">
        {TABS.map((t) => (
          <PageLink
            key={t.id}
            href={hashOf({ ...view, tab: t.id })}
            aria-current={tab === t.id ? 'page' : undefined}
            onGo={() => onGo({ tab: t.id })}
            className={cn(
              'rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-2.5',
              tab === t.id && 'bg-foreground/8 font-medium text-foreground hover:bg-foreground/8',
            )}
          >
            {t.title}
          </PageLink>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={onAddJob} aria-label="Add job">
          <PlusIcon />
          <span className="hidden sm:inline">Add job</span>
        </Button>
        <RunButton task={task} onOpen={onRun} onShowConsole={onShowConsole} onStopped={onStopped} onError={onError} />
      </div>
    </header>
  )
}
