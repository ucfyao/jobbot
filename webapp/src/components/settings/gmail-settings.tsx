import { CheckCircle2Icon, ExternalLinkIcon, LogInIcon, UnplugIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { connectMail, disconnectMail, getMail, saveMailClient } from '@/api/client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { Textarea } from '@/components/ui/textarea'
import { useRefreshable } from '@/hooks/useRefreshable'
import { confirmed } from '@/lib/confirm'
import { errorText } from '@/lib/format'

const CONSOLE = 'https://console.cloud.google.com'

export function GmailSettings({ busy }: { busy: boolean }) {
  const mail = useRefreshable(getMail)
  const [json, setJson] = useState('')
  const account = mail.data?.account

  // Connecting runs as a task (a browser tab asks for access): look again while it may be finishing.
  useEffect(() => {
    const id = setInterval(mail.refresh, 4000)
    return () => clearInterval(id)
  }, [mail.refresh])

  async function saveClient() {
    try {
      await saveMailClient(json)
      setJson('')
      mail.refresh()
      toast.success('OAuth client saved')
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  async function connect() {
    try {
      await connectMail()
      toast.info('A browser tab opened', { description: 'Choose your account and allow read access.' })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  async function disconnect() {
    if (!(await confirmed({ title: 'Disconnect Gmail?', text: 'jobbot gives its access back to Google and stops reading replies. To connect again, you allow it once more.', action: 'Disconnect' }))) return
    try {
      await disconnectMail()
      mail.refresh()
      toast.success('Gmail disconnected', { description: 'jobbot gave its access back to Google.' })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  return (
    <div className="space-y-3">
      <div>
        <h3 className="font-medium">Gmail</h3>
        <p className="text-sm text-muted-foreground">
          Reads replies from employers on each run and updates the applications they are about.
        </p>
      </div>
      {!account && <Skeleton className="h-24" />}
      {account?.connected && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3">
          <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-700 dark:text-emerald-400">
            <CheckCircle2Icon /> Connected
          </Badge>
          <span className="flex-1 text-sm">{account.email}</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={connect}>
            <LogInIcon /> Connect again
          </Button>
          <Button size="sm" variant="ghost" onClick={disconnect}>
            <UnplugIcon /> Disconnect
          </Button>
        </div>
      )}
      {account && !account.connected && (
        <div className="space-y-4">
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
            <li>
              In{' '}
              <a className="inline-flex items-center gap-0.5 text-foreground underline underline-offset-2" href={CONSOLE} target="_blank" rel="noreferrer">
                Google Cloud Console <ExternalLinkIcon className="size-3" />
              </a>{' '}
              create a project and enable the <b>Gmail API</b>.
            </li>
            <li>
              Under Google Auth Platform, set up the consent screen as <b>External</b> and add your own address as a test user.
            </li>
            <li>
              Create an OAuth client of type <b>Desktop app</b>, download its JSON and paste it below.
            </li>
          </ol>
          {!account.client ? (
            <Field>
              <FieldLabel htmlFor="gmail-client">OAuth client JSON</FieldLabel>
              <Textarea
                id="gmail-client"
                rows={4}
                className="font-mono text-xs"
                placeholder='{"installed": {"client_id": "…", "client_secret": "…", …}}'
                value={json}
                onChange={(e) => setJson(e.target.value)}
              />
              <FieldDescription>Kept in data/profiles on this computer only, never in the config files.</FieldDescription>
              <div>
                <Button size="sm" disabled={!json.trim()} onClick={saveClient}>
                  Save client
                </Button>
              </div>
            </Field>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" disabled={busy} onClick={connect}>
                <LogInIcon /> Connect Gmail
              </Button>
              <span className="text-xs text-muted-foreground">
                Google calls the app unverified: it is your own, so choose Continue. In testing mode Google asks again every 7 days.
              </span>
            </div>
          )}
        </div>
      )}
      {busy && <p className="text-xs text-muted-foreground">Something is running: connect when it is done.</p>}
    </div>
  )
}
