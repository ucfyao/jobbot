import { CheckCircle2Icon, CircleDashedIcon, LogInIcon, ShieldAlertIcon } from 'lucide-react'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { getAccounts, startLogin } from '@/api/client'
import type { Account } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText, formatDate } from '@/lib/format'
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

/** Sign-ins jobbot applies with, and Gmail for replies. */
export function IntegrationsSettings({ busy }: { busy: boolean }) {
  const accounts = useRefreshable(getAccounts)

  // A sign-in runs as a task; look again while one may be finishing.
  useEffect(() => {
    const id = setInterval(accounts.refresh, 4000)
    return () => clearInterval(id)
  }, [accounts.refresh])

  async function signIn(platform: string) {
    try {
      await startLogin(platform)
      toast.info(`A browser window opened for ${PLATFORMS[platform]?.title ?? platform}`, {
        description: platform === 'linkedin' ? 'jobbot notices when you are signed in.' : 'Sign in, then confirm in the run log below.',
      })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div>
          <h3 className="font-medium">Sign-ins</h3>
          <p className="text-muted-foreground">Sessions are kept on this computer only. You sign in yourself in a visible browser window; jobbot never sees the password.</p>
        </div>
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
      </div>

      <GmailSettings busy={busy} />
    </div>
  )
}
