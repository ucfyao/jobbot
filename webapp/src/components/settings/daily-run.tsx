import { CalendarClockIcon, CopyIcon, ShieldAlertIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { getSchedule, installSchedule, removeSchedule } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText } from '@/lib/format'
import { Section } from './form-kit'

/** The daily run: a macOS launch agent (or a cron line elsewhere), not a config key. */
export function DailyRun() {
  const schedule = useRefreshable(getSchedule)
  const [at, setAt] = useState('08:00')
  const s = schedule.data

  useEffect(() => {
    if (s?.at) setAt(s.at)
  }, [s?.at])

  async function install() {
    try {
      await installSchedule(at, s?.stages ?? [])
      schedule.refresh()
      toast.success(`jobbot runs every day at ${at}`)
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  async function remove() {
    try {
      await removeSchedule()
      schedule.refresh()
      toast.success('The daily run is off')
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  return (
    <Section title="Daily run" description="Runs on its own every day: finds new jobs, scores them, tailors CVs for the good ones and checks for replies. It never sends an application.">
        {!s && <Skeleton className="h-24" />}
        {s && !s.supported && (
          <Field>
            <FieldLabel>Add this line with crontab -e</FieldLabel>
            <code className="block overflow-x-auto rounded-md bg-muted p-3 text-xs">{s.cron_line}</code>
          </Field>
        )}
        {s?.supported && (
          <>
            <div className="flex flex-wrap items-end gap-4">
              <Field className="w-36">
                <FieldLabel htmlFor="run-at">Time</FieldLabel>
                <Input id="run-at" type="time" value={at} onChange={(e) => setAt(e.target.value)} />
              </Field>
              <div className="flex items-center gap-2 pb-1 text-sm">
                <CalendarClockIcon className="size-4 text-muted-foreground" />
                {s.installed ? (
                  <span>
                    On, every day at <b>{s.at}</b>
                    {s.last_exit && <span className="text-muted-foreground"> · {s.last_exit}</span>}
                  </span>
                ) : (
                  <span className="text-muted-foreground">Off</span>
                )}
              </div>
              <div className="ml-auto flex gap-2">
                {s.installed && (
                  <Button variant="ghost" size="sm" onClick={remove}>
                    Turn off
                  </Button>
                )}
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button size="sm" disabled={s.installed && s.at === at}>
                      {s.installed ? 'Change time' : 'Turn on'}
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Run jobbot every day at {at}?</AlertDialogTitle>
                      <AlertDialogDescription asChild>
                        <div className="space-y-2">
                          <p>
                            This installs a macOS launch agent (<code>~/Library/LaunchAgents/com.jobbot.run.plist</code>) that runs{' '}
                            <b>{(s.stages.length ? s.stages : s.default_stages).join(', ')}</b> while you are logged in.
                          </p>
                          <p>It uses your subscription within the daily limits set under Advanced, and never sends an application.</p>
                        </div>
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction onClick={install}>Install</AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
            <FieldDescription>Logs: {s.logs}</FieldDescription>
            {s.guarded.length > 0 && (
              <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
                <ShieldAlertIcon />
                <AlertTitle>macOS needs your permission for this</AlertTitle>
                <AlertDescription className="space-y-2 text-amber-900/80 dark:text-amber-200/80">
                  <p>
                    jobbot lives in a folder macOS protects ({s.guarded.map((g) => g.replace(/^\/Users\/[^/]+/, '~')).join(', ')}). A scheduled run cannot read it until
                    you give Full Disk Access to its Python: System Settings → Privacy &amp; Security → Full Disk Access → + → this file.
                  </p>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded bg-background/60 px-2 py-1 text-xs">{s.python}</code>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Copy path"
                      onClick={() => navigator.clipboard.writeText(s.python).then(() => toast.success('Path copied'))}
                    >
                      <CopyIcon />
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}
          </>
        )}
    </Section>
  )
}
