import { ArrowRightIcon, CheckCircle2Icon, CircleIcon, OctagonAlertIcon, XIcon } from 'lucide-react'
import type { SetupId, SetupView } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import { cn } from '@/lib/utils'

const ITEMS: Record<SetupId, { title: string; action: string }> = {
  profile: { title: 'Fill in your profile', action: 'Edit profile' },
  masters: { title: 'Add your own master CVs', action: 'Edit masters' },
  searches: { title: 'Choose what to search for', action: 'Set searches' },
  first_run: { title: 'Run the pipeline once', action: 'Run' },
  linkedin: { title: 'Sign in to LinkedIn', action: 'Sign in' },
  gmail: { title: 'Connect Gmail to track replies', action: 'Connect' },
  schedule: { title: 'Turn on the daily run', action: 'Set up' },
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

/** What is left to set up. Hidden once done, or dismissed until something new comes up. */
export function SetupChecklist({ setup, onGo }: { setup: SetupView | null; onGo: (id: SetupId) => void }) {
  const [dismissed, setDismissed] = useLocalStorageState<string>('jobbot-setup-dismissed', '')
  if (!setup) return null
  const open = setup.items.filter((i) => !i.done)
  const key = open.map((i) => i.id).join(',')
  if (open.length === 0 || dismissed === key) return null
  const required = setup.items.filter((i) => !i.optional)
  const doneRequired = required.filter((i) => i.done).length

  return (
    <Card className="mb-4 gap-3 py-4">
      <CardHeader className="px-4">
        <CardTitle className="text-base">{doneRequired < required.length ? 'Finish setting up jobbot' : 'A couple of optional steps'}</CardTitle>
        <CardDescription>
          {doneRequired} of {required.length} required steps done
        </CardDescription>
        <CardAction>
          <Button variant="ghost" size="icon-sm" aria-label="Hide until something changes" onClick={() => setDismissed(key)}>
            <XIcon />
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="px-4">
        <ul className="divide-y">
          {setup.items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 py-2">
              {item.done ? (
                <CheckCircle2Icon className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <CircleIcon className="size-4 shrink-0 text-muted-foreground" />
              )}
              <div className="min-w-0 flex-1">
                <span className={cn('text-sm', item.done && 'text-muted-foreground line-through')}>{ITEMS[item.id].title}</span>
                {item.optional && <span className="ml-2 text-xs text-muted-foreground">optional</span>}
                {!item.done && item.detail && <div className="truncate text-xs text-muted-foreground">{item.detail}</div>}
              </div>
              {!item.done && (
                <Button size="sm" variant={item.optional ? 'ghost' : 'outline'} onClick={() => onGo(item.id)}>
                  {ITEMS[item.id].action}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
