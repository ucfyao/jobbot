import { BellRingIcon, ChevronDownIcon, Loader2Icon, PlayIcon } from 'lucide-react'
import { useState } from 'react'
import { startApply, startRun, syncMail } from '@/api/client'
import type { Overview, TaskState } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { errorText } from '@/lib/format'

const STAGES = ['discover', 'enrich', 'score', 'draft', 'cover', 'track']
const DEFAULT_STAGES = ['discover', 'enrich', 'score', 'draft', 'track']

interface Props {
  task: TaskState | null
  overview: Overview | null
  mailConnected: boolean
  onStarted: () => void // a task began: show the console
  onShowConsole: () => void
  onError: (message: string) => void
  /** Config that would make a run fail: listed in the menu, and runs and applies wait until it is fixed. */
  configErrors: string[]
  onCheckConfig: () => void // the menu opened: check the config again
  onFixConfig: () => void
}

/** Start a run, an apply or a Gmail read; while one goes, the button shows it and opens the log. */
export function RunMenu({ task, overview, mailConnected, onStarted, onShowConsole, onError, configErrors, onCheckConfig, onFixConfig }: Props) {
  const [stagesOpen, setStagesOpen] = useState(false)
  const [applyOpen, setApplyOpen] = useState(false)
  const [stages, setStages] = useState<string[]>(DEFAULT_STAGES)
  const [limit, setLimit] = useState('5')
  const waiting = task?.decisions.length ?? 0
  const ready = overview?.by_status.ready ?? 0
  const blocked = configErrors.length > 0

  const applyLimit = () => Math.min(50, Math.max(1, Math.trunc(Number(limit)) || 1))

  async function go(start: () => Promise<unknown>) {
    try {
      await start()
      onStarted()
    } catch (e) {
      onError(errorText(e))
    }
  }

  if (waiting > 0)
    return (
      <Button size="sm" onClick={onShowConsole} className="bg-amber-500 text-white hover:bg-amber-500/90">
        <BellRingIcon /> {waiting} waiting for you
      </Button>
    )
  if (task?.running) {
    const stage = task.stages.find((s) => s.state === 'running')
    return (
      <Button size="sm" variant="outline" onClick={onShowConsole} className="border-sky-300 text-sky-700 dark:border-sky-800 dark:text-sky-300">
        <Loader2Icon className="animate-spin" />
        {stage ? `${stage.stage} ${stage.total !== null ? `${stage.done}/${stage.total}` : ''}` : task.label}
      </Button>
    )
  }

  const calls = overview ? Object.entries(overview.calls_today) : []
  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && onCheckConfig()}>
        <DropdownMenuTrigger asChild>
          <Button size="sm">
            <PlayIcon /> Run <ChevronDownIcon className="opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          {blocked && (
            <>
              <DropdownMenuLabel className="text-xs font-normal text-destructive">
                <div className="font-medium">The config has errors: runs will not start until they are fixed</div>
                <ul className="mt-1 list-disc pl-4 break-words">
                  {configErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={onFixConfig}>Open the files</DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem disabled={blocked} onSelect={() => go(() => startRun(DEFAULT_STAGES))}>
            <div>
              <div className="font-medium">Run</div>
              <div className="text-xs text-muted-foreground">discover → enrich → score → draft → track</div>
            </div>
          </DropdownMenuItem>
          <DropdownMenuItem disabled={blocked} onSelect={() => setStagesOpen(true)}>Run stages…</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">{ready} ready to apply</DropdownMenuLabel>
          <DropdownMenuItem disabled={blocked || ready === 0} onSelect={() => go(() => startApply(true, applyLimit()))}>
            Dry run: fill the forms, send nothing
          </DropdownMenuItem>
          <DropdownMenuItem disabled={blocked || ready === 0} onSelect={() => setApplyOpen(true)}>
            Apply, confirming each send…
          </DropdownMenuItem>
          {mailConnected && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => go(syncMail)}>Read Gmail</DropdownMenuItem>
            </>
          )}
          {calls.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <div className="px-2 py-1.5 text-xs text-muted-foreground">
                Model calls today:{' '}
                {calls.map(([stage, n]) => `${stage} ${n}/${overview?.caps[stage] ?? '–'}`).join(' · ')}
                {overview?.limit_hit && <span className="text-destructive"> · subscription limit hit</span>}
              </div>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={stagesOpen} onOpenChange={setStagesOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Run stages</DialogTitle>
            <DialogDescription>Stages run in pipeline order. Those that call the model use quota.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-3">
            {STAGES.map((stage) => (
              <Label key={stage} className="cursor-pointer font-normal">
                <Checkbox checked={stages.includes(stage)} onCheckedChange={() => setStages((s) => (s.includes(stage) ? s.filter((x) => x !== stage) : [...s, stage]))} />
                {stage}
              </Label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setStagesOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={blocked || stages.length === 0}
              onClick={() => {
                setStagesOpen(false)
                go(() => startRun(stages))
              }}
            >
              <PlayIcon /> Run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Apply to ready applications</DialogTitle>
            <DialogDescription>Each form is filled, then waits in the run log for you to send it or not.</DialogDescription>
          </DialogHeader>
          <Label className="font-normal">
            At most
            <Input
              type="number"
              min={1}
              max={50}
              className="h-8 w-20"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
            applications
          </Label>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setApplyOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={blocked}
              onClick={() => {
                setApplyOpen(false)
                go(() => startApply(false, applyLimit()))
              }}
            >
              Start
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
