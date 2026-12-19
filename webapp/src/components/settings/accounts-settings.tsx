import { CalendarClockIcon, CheckCircle2Icon, CircleDashedIcon, CopyIcon, LogInIcon, ShieldAlertIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { getAccounts, getSchedule, installSchedule, removeSchedule, startLogin } from '@/api/client'
import type { Account } from '@/api/types'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText, formatDate } from '@/lib/format'
import { Section } from './form-kit'
import { GmailSettings } from './gmail-settings'

const PLATFORMS: Record<string, { title: string; why: string }> = {
  linkedin: { title: 'LinkedIn', why: 'Easy Apply. Searching needs no sign-in.' },
  indeed: { title: 'Indeed', why: 'Applying on Indeed.' },
  seek: { title: 'SEEK', why: 'Applying on SEEK.' },
}

function SessionState({ account }: { account: Account }) {
  if (!account.saved)
    return (
      <Badge variant="outline" className="gap-1 text-muted-foreground">
        <CircleDashedIcon /> Not signed in
      </Badge>
    )
  const expired = account.expires_at !== null && new Date(account.expires_at) < new Date()
  if (expired)
    return (
      <Badge variant="outline" className="gap-1 border-destructive/40 text-destructive">
        <ShieldAlertIcon /> Expired
      </Badge>
    )
  return (
    <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-400">
      <CheckCircle2Icon /> Saved {account.saved_at && formatDate(account.saved_at)}
    </Badge>
  )
}

export function AccountsSettings({ busy }: { busy: boolean }) {
  const accounts = useRefreshable(getAccounts)
  const schedule = useRefreshable(getSchedule)
  const [at, setAt] = useState('08:00')
  const s = schedule.data

  // A sign-in runs as a task; look again while one may be finishing.
  useEffect(() => {
    const id = setInterval(accounts.refresh, 4000)
    return () => clearInterval(id)
  }, [accounts.refresh])
  useEffect(() => {
    if (s?.at) setAt(s.at)
  }, [s?.at])

  async function signIn(platform: string) {
    try {
      await startLogin(platform)
      toast.info(`A browser window opened for ${PLATFORMS[platform]?.title ?? platform}`, {
        description: platform === 'linkedin' ? 'jobbot notices when you are signed in.' : 'Sign in, then confirm in the Run panel.',
      })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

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
    <div className="space-y-6">
      <Section title="Sign-ins" description="Sessions are kept on this computer only. You sign in yourself in a visible browser window; jobbot never sees the password.">
        <div className="divide-y rounded-lg border">
          {!accounts.data &&
            Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="p-3">
                <Skeleton className="h-9" />
              </div>
            ))}
          {accounts.data?.map((account) => {
            const p = PLATFORMS[account.platform] ?? { title: account.platform, why: '' }
            return (
              <div key={account.platform} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{p.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {p.why}
                    {account.expires_at && ` Session runs until ${formatDate(account.expires_at)}.`}
                  </div>
                </div>
                <SessionState account={account} />
                <Button size="sm" variant="outline" disabled={busy} onClick={() => signIn(account.platform)}>
                  <LogInIcon /> {account.saved ? 'Sign in again' : 'Sign in'}
                </Button>
              </div>
            )
          })}
        </div>
        {busy && <p className="text-xs text-muted-foreground">Something is running: sign in when it is done.</p>}
      </Section>

      <GmailSettings busy={busy} />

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
                          <p>It uses your subscription within the daily limits on the Pipeline page, and never sends an application.</p>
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
    </div>
  )
}
