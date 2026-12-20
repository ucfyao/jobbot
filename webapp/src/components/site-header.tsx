import { PlusIcon } from 'lucide-react'
import type { Overview, TaskState } from '@/api/types'
import { RunMenu } from '@/components/run/run-menu'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'

interface Props {
  title: string
  task: TaskState | null
  overview: Overview | null
  mailConnected: boolean
  onShowConsole: () => void
  onStarted: () => void
  onAddJob: () => void
  onError: (message: string) => void
}

export function SiteHeader({ title, task, overview, mailConnected, onShowConsole, onStarted, onAddJob, onError }: Props) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background">
      <div className="flex w-full items-center gap-2 px-4 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />
        <h1 className="text-base font-medium">{title}</h1>
        <div className="ml-auto flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={onAddJob} aria-label="Add job">
            <PlusIcon />
            <span className="hidden sm:inline">Add job</span>
          </Button>
          <RunMenu task={task} overview={overview} mailConnected={mailConnected} onStarted={onStarted} onShowConsole={onShowConsole} onError={onError} />
        </div>
      </div>
    </header>
  )
}
