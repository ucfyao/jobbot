import { CheckIcon, MailIcon, RefreshCwIcon, Undo2Icon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { confirmMail, dismissMail, getJobs, syncMail, undoMail } from '@/api/client'
import type { JobSummary, MailItem, MailStage, MailView, Status } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText, formatDate } from '@/lib/format'

const STAGES: Record<MailStage, string> = {
  applied: 'Application received',
  replied: 'Replied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  no_change: 'Nothing new',
}
const OPEN: Status[] = ['ready', 'blocked', 'needs_manual', 'awaiting_submit', 'submitted', 'replied', 'interview', 'ghosted']

function sender(raw: string) {
  return raw.replace(/\s*<[^>]+>$/, '').replace(/^"|"$/g, '') || raw
}

function Pending({ item, applications, onDone }: { item: MailItem; applications: JobSummary[]; onDone: (view: MailView) => void }) {
  const [app, setApp] = useState(item.application_id ? String(item.application_id) : '')
  const [stage, setStage] = useState<MailStage>(item.stage)
  const [busy, setBusy] = useState(false)

  async function act(go: () => Promise<MailView>, done: string) {
    setBusy(true)
    try {
      onDone(await go())
      toast.success(done)
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-sm font-medium">{item.subject || '(no subject)'}</span>
        <span className="text-xs text-muted-foreground">
          {sender(item.sender)} · {formatDate(item.received_at)}
        </span>
      </div>
      <p className="line-clamp-2 text-sm text-muted-foreground">{item.snippet}</p>
      {item.reason && (
        <p className="text-xs text-muted-foreground">
          jobbot's guess ({item.confidence}% sure): {item.reason}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={app} onValueChange={setApp}>
          <SelectTrigger size="sm" className="w-72" aria-label="Application">
            <SelectValue placeholder="Which application?" />
          </SelectTrigger>
          <SelectContent>
            {applications.map((a) => (
              <SelectItem key={a.application_id} value={String(a.application_id)}>
                {a.company}: {a.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={stage} onValueChange={(v) => setStage(v as MailStage)}>
          <SelectTrigger size="sm" className="w-48" aria-label="What it means">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(STAGES).map(([id, label]) => (
              <SelectItem key={id} value={id}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" disabled={busy || !app} onClick={() => act(() => confirmMail(item.id, Number(app), stage), 'Saved')}>
          <CheckIcon /> Confirm
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => dismissMail(item.id), 'Dismissed')}>
          <XIcon /> Not about an application
        </Button>
      </div>
    </div>
  )
}

export function MailPage({ mail, onChange, busy, onSetup }: { mail: MailView | null; onChange: () => void; busy: boolean; onSetup: () => void }) {
  const open = useRefreshable(
    () => getJobs({ status: OPEN, platform: [], min_score: null, q: '', sort: 'updated', page: 1, page_size: 200 }),
    [mail?.pending.length],
  )
  const applications = open.data?.items ?? []

  async function readNow() {
    try {
      await syncMail()
      toast.info('Reading Gmail…', { description: 'Follow it in the run log below.' })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  async function undo(item: MailItem) {
    try {
      await undoMail(item.id)
      onChange()
      toast.success('Undone', { description: 'The email is back in the list to confirm.' })
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  if (!mail) return <Skeleton className="h-64 max-w-4xl" />
  if (!mail.account.connected)
    return (
      <Card className="max-w-4xl">
        <CardHeader>
          <CardTitle>Gmail is not connected</CardTitle>
          <CardDescription>
            Connect it and jobbot reads replies from employers on each run (read-only), and updates the applications they are about: received, interview,
            rejected or offer.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button onClick={onSetup}>
            <MailIcon /> Set up Gmail
          </Button>
        </CardContent>
      </Card>
    )

  return (
    <div className="max-w-4xl space-y-4">
      <Card className="gap-0 pb-0">
        <CardHeader className="border-b pb-4">
          <CardTitle>To confirm</CardTitle>
          <CardDescription>
            Emails jobbot was not sure about. Reading {mail.account.email}; the daily run reads new ones.
          </CardDescription>
          <CardAction>
            <Button size="sm" variant="outline" disabled={busy} onClick={readNow}>
              <RefreshCwIcon /> Read now
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="divide-y p-0">
          {mail.pending.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing to confirm.</p>}
          {mail.pending.map((item) => (
            <Pending key={item.id} item={item} applications={applications} onDone={onChange} />
          ))}
        </CardContent>
      </Card>

      <Card className="gap-0 pb-0">
        <CardHeader className="border-b pb-4">
          <CardTitle>Recent</CardTitle>
          <CardDescription>Emails linked to an application. A change jobbot made can be undone.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y p-0">
          {mail.recent.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">None yet.</p>}
          {mail.recent.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">
                  <span className="font-medium">{item.company}</span>
                  <span className="text-muted-foreground"> · {item.subject}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  {sender(item.sender)} · {formatDate(item.received_at)}
                </div>
              </div>
              <Badge variant={item.state === 'changed' ? 'default' : 'secondary'}>
                {item.state === 'changed' ? `→ ${STAGES[item.stage]}` : 'Linked'}
              </Badge>
              {item.state === 'changed' && (
                <Button size="sm" variant="ghost" onClick={() => undo(item)}>
                  <Undo2Icon /> Undo
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
