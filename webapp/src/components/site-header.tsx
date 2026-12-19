import { BellRingIcon, Loader2Icon, PlayIcon } from 'lucide-react'
import type { TaskState } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarTrigger } from '@/components/ui/sidebar'

interface Props {
  title: string
  task: TaskState | null
  onOpenTask: () => void
}

export function SiteHeader({ title, task, onOpenTask }: Props) {
  const waiting = task?.decisions.length ?? 0
  return (
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 backdrop-blur">
      <div className="flex w-full items-center gap-2 px-4 lg:px-6">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mx-1 data-[orientation=vertical]:h-4" />
        <h1 className="text-base font-medium">{title}</h1>
        <div className="ml-auto flex items-center gap-2">
          {waiting > 0 ? (
            <Button size="sm" onClick={onOpenTask} className="bg-amber-500 text-white hover:bg-amber-500/90">
              <BellRingIcon />
              {waiting} waiting for you
            </Button>
          ) : task?.running ? (
            <Button size="sm" variant="outline" onClick={onOpenTask}>
              <Loader2Icon className="animate-spin" />
              {task.label}
            </Button>
          ) : (
            <Button size="sm" onClick={onOpenTask}>
              <PlayIcon />
              Run
            </Button>
          )}
        </div>
      </div>
    </header>
  )
}
