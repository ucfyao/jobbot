import { BellRingIcon, Loader2Icon, SquareIcon } from 'lucide-react'
import { stopTask } from '@/api/client'
import type { TaskState } from '@/api/types'
import { Button } from '@/components/ui/button'
import { errorText } from '@/lib/format'
import { titleOf } from '@/lib/steps'

interface Props {
  task: TaskState | null
  onOpen: () => void // the Run dialog: nothing starts from here
  onShowConsole: () => void
  onStopped: () => void
  onError: (message: string) => void
}

/** Opens the Run dialog; while something runs, how far it is and a way to stop it. A phone only has room for icons: the console bar says the rest. */
export function RunButton({ task, onOpen, onShowConsole, onStopped, onError }: Props) {
  if (!task?.running)
    return (
      <Button
        // The one coloured button: amber, green and sky already mean a state.
        className="run-glow relative px-3 pointer-coarse:h-11"
        aria-haspopup="dialog"
        title="Choose steps and start a run"
        onClick={onOpen}
      >
        <span className="run-tints" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M10 3c.7 6.3 2.7 8.3 9 9-6.3.7-8.3 2.7-9 9-.7-6.3-2.7-8.3-9-9 6.3-.7 8.3-2.7 9-9z" />
          <path d="M19.5 1.5c.3 2.5 1 3.2 3.5 3.5-2.5.3-3.2 1-3.5 3.5-.3-2.5-1-3.2-3.5-3.5 2.5-.3 3.2-1 3.5-3.5z" />
        </svg>
        Run
      </Button>
    )
  const waiting = task.decisions.length
  const stage = task.stages.find((s) => s.state === 'running')
  return (
    <div className="flex shrink-0 items-center gap-2">
      {waiting > 0 ? (
        <Button onClick={onShowConsole} className="bg-amber-700 text-white hover:bg-amber-700/90">
          <BellRingIcon /> {waiting} <span className="max-sm:sr-only">waiting for you</span>
        </Button>
      ) : (
        <Button variant="outline" onClick={onShowConsole} className="border-sky-300 text-sky-700 dark:border-sky-800 dark:text-sky-300">
          <Loader2Icon className="animate-spin motion-reduce:animate-none" />
          <span className="max-w-40 truncate max-sm:sr-only">{stage ? `${titleOf(stage.stage)} ${stage.total !== null ? `${stage.done}/${stage.total}` : ''}` : task.label}</span>
        </Button>
      )}
      <Button
        variant="outline"
        className="text-destructive"
        disabled={task.stopping}
        aria-label={task.stopping ? 'Stopping' : 'Stop'}
        onClick={() =>
          stopTask()
            .catch((e) => onError(errorText(e)))
            .finally(onStopped)
        }
      >
        <SquareIcon /> <span className="hidden sm:inline">{task.stopping ? 'Stopping…' : 'Stop'}</span>
      </Button>
    </div>
  )
}
