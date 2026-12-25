import { ArrowRightIcon, CheckCircle2Icon, ChevronDownIcon, CircleIcon, OctagonAlertIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import type { SetupId, SetupItem, SetupView } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { cn } from '@/lib/utils'

const ITEMS: Record<SetupId, { title: string; action: string }> = {
  profile: { title: 'Fill in your profile', action: 'Edit profile' },
  masters: { title: 'Add your own master CVs', action: 'Edit masters' },
  preferences: { title: 'Write what jobs you want', action: 'Edit preferences' },
  searches: { title: 'Choose what to search for', action: 'Set searches' },
  first_run: { title: 'Run the pipeline once', action: 'Run' },
  linkedin: { title: 'Sign in to LinkedIn', action: 'Sign in' },
  gmail: { title: 'Connect Gmail to track replies', action: 'Connect' },
  schedule: { title: 'Turn on the daily run', action: 'Set up' },
  answers: { title: 'Set fixed answers for forms', action: 'Set answers' },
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
        <Button size="sm" variant="outline" className="mt-2" onClick={onFix}>
          Open the files <ArrowRightIcon />
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** What is left to set up: one line with the next step, the rest on demand. A reminder only: nothing waits on it.
 * Gone once the required steps are done, or dismissed until the open steps change. */
export function SetupChecklist({ setup, onGo }: { setup: SetupView | null; onGo: (id: SetupId) => void }) {
  const [dismissed, setDismissed] = useLocalStorageState<string>('jobbot-setup-dismissed', '')
  const [expanded, setExpanded] = useState(false)
  if (!setup) return null
  const open = setup.items.filter((i) => !i.done)
  const key = open.map((i) => i.id).join(',')
  if (open.length === 0 || dismissed === key) return null
  const required = setup.items.filter((i) => !i.optional)
  const optional = setup.items.filter((i) => i.optional)
  const doneRequired = required.filter((i) => i.done).length
  const next = required.find((i) => !i.done)
  if (!next) return null // optional steps live in Settings and Run: no reminder for them here
  const dismiss = (
    <Button variant="ghost" size="icon-sm" aria-label="Hide until something changes" title="Hide until something changes" onClick={() => setDismissed(key)}>
      <XIcon />
    </Button>
  )

  return (
    <div className="mb-4 rounded-lg border bg-card text-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
        <div className="flex items-center gap-2" title={`${doneRequired} of ${required.length} required steps done`}>
          <span className="font-medium">Setup</span>
          <div
            className="h-1.5 w-20 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Setup progress"
            aria-valuemin={0}
            aria-valuemax={required.length}
            aria-valuenow={doneRequired}
          >
            <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(doneRequired / required.length) * 100}%` }} />
          </div>
          <span className="text-xs text-muted-foreground tabular-nums">
            {doneRequired}/{required.length}
          </span>
        </div>
        <div className="min-w-0 flex-1 truncate">
          <span className="text-muted-foreground">Next: </span>
          <span className="font-medium">{ITEMS[next.id].title}</span>
          {next.detail && <span className="text-muted-foreground"> · {next.detail}</span>}
        </div>
        <div className="flex items-center gap-1">
          <Button size="sm" onClick={() => onGo(next.id)}>
            {ITEMS[next.id].action}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
          <Button variant="ghost" size="sm" aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
            All steps
            <ChevronDownIcon data-icon="inline-end" className={cn('transition-transform duration-200', expanded && 'rotate-180')} />
          </Button>
          {dismiss}
        </div>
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
                {ITEMS[item.id].title}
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
