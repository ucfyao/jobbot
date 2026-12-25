import { ArrowRightIcon, CheckCircle2Icon, ChevronDownIcon, CircleIcon, OctagonAlertIcon } from 'lucide-react'
import { useState } from 'react'
import type { SetupId, SetupItem, SetupView } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { brokenFile } from '@/lib/config-files'
import { cn } from '@/lib/utils'

const TITLES: Record<SetupId, string> = {
  profile: 'Fill in your details',
  masters: 'Add your CV',
  preferences: 'Write what jobs you want',
  searches: 'Choose what to search for',
  first_run: 'Run the pipeline once',
  linkedin: 'Sign in to LinkedIn',
  gmail: 'Connect Gmail to track replies',
  schedule: 'Turn on the daily run',
  answers: 'Set fixed answers for forms',
}

/** Config that would make the next run fail: shown on every page until fixed. */
export function ConfigErrors({ errors, onFix }: { errors: string[]; onFix: () => void }) {
  if (errors.length === 0) return null
  return (
    <Alert variant="destructive" className="mb-4">
      <OctagonAlertIcon />
      <AlertTitle>The config has errors: runs will not start until they are fixed</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
        {brokenFile(errors) && (
          <Button size="sm" variant="outline" className="mt-2" onClick={onFix}>
            Fix it <ArrowRightIcon />
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

/** What is left to set up: one line with the next step, the rest on demand. It stays until every required
 * step is done: runs refuse to start before then (optional steps live in Settings and Run). */
export function SetupChecklist({ setup, onGo, className }: { setup: SetupView | null; onGo: (id: SetupId) => void; className?: string }) {
  const [expanded, setExpanded] = useState(false)
  if (!setup) return null
  const open = setup.items.filter((i) => !i.done)
  if (open.length === 0) return null
  const required = setup.items.filter((i) => !i.optional)
  const optional = setup.items.filter((i) => i.optional)
  const doneRequired = required.filter((i) => i.done).length
  const next = required.find((i) => !i.done)
  if (!next) return null // optional steps live in Settings and Run: no reminder for them here

  return (
    <div className={cn('rounded-lg border bg-card text-sm', className)}>
      {/* A click anywhere on the row opens the steps, except on the next step's name, which goes to it.
          The arrow is the row's button for the keyboard: its click reaches the row. */}
      <div
        onClick={() => setExpanded((v) => !v)}
        className={cn(
          'flex cursor-pointer items-center gap-4 rounded-lg px-4 py-2.5 transition-colors hover:bg-muted/50 pointer-coarse:min-h-11',
          expanded && 'rounded-b-none',
        )}
      >
        <span className="flex shrink-0 items-center gap-2" title={`${doneRequired} of ${required.length} required steps done`}>
          <span className="font-medium">Setup</span>
          <span className="h-1.5 w-20 overflow-hidden rounded-full bg-muted max-sm:hidden" aria-hidden>
            <span className="block h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(doneRequired / required.length) * 100}%` }} />
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {doneRequired}/{required.length}
          </span>
        </span>
        <span className="min-w-0 flex-1 truncate">
          <span className="text-muted-foreground">Next: </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onGo(next.id)
            }}
            className="cursor-pointer rounded-sm font-medium underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset"
          >
            {TITLES[next.id]}
            <ArrowRightIcon className="ml-1 inline size-3.5 align-[-2px] text-muted-foreground" />
          </button>
          {next.detail && <span className="text-muted-foreground"> · {next.detail}</span>}
        </span>
        <button
          type="button"
          aria-expanded={expanded}
          aria-label="All setup steps"
          className="shrink-0 cursor-pointer rounded-sm text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <ChevronDownIcon className={cn('size-4 transition-transform duration-200', expanded && 'rotate-180')} />
        </button>
      </div>
      {expanded && (
        <div className="grid gap-x-6 gap-y-3 border-t px-4 py-3 md:grid-cols-2">
          <StepGroup label="Required" items={required} onGo={onGo} />
          <StepGroup label="Optional" items={optional} onGo={onGo} />
        </div>
      )}
    </div>
  )
}

function StepGroup({ label, items, onGo }: { label: string; items: SetupItem[]; onGo: (id: SetupId) => void }) {
  return (
    <div>
      <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              disabled={item.done}
              onClick={() => onGo(item.id)}
              className="group flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:cursor-default disabled:hover:bg-transparent"
            >
              {item.done ? (
                <CheckCircle2Icon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <CircleIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className={cn('min-w-0 flex-1 truncate', item.done && 'text-muted-foreground')}>
                {TITLES[item.id]}
                {!item.done && item.detail && <span className="text-muted-foreground"> · {item.detail}</span>}
              </span>
              {!item.done && <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
