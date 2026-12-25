import { ArrowRightIcon, CheckIcon, MailIcon, RefreshCwIcon, Undo2Icon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { confirmMail, dismissMail, getJobs, syncMail, undoMail } from '@/api/client'
import type { JobSummary, MailItem, MailStage, MailView, Status } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useRefreshable } from '@/hooks/useRefreshable'
import { errorText, formatDate, statusText } from '@/lib/format'

// What an email can mean: news is called by the word of the status it leads to (read when shown: the words
// arrive after this module loads).
const STAGES: MailStage[] = ['applied', 'replied', 'interview', 'offer', 'rejected', 'no_change']
const stageText = (stage: MailStage) => (stage === 'applied' ? 'Application received' : stage === 'no_change' ? 'Nothing new' : statusText(stage))
const OPEN: Status[] = ['ready', 'submitted', 'replied', 'interview', 'ghosted'] // mail/sync.py OPEN

function sender(raw: string) {
  return raw.replace(/\s*<[^>]+>$/, '').replace(/^"|"$/g, '') || raw
}

function Pending({ item, applications, onDone }: { item: MailItem; applications: JobSummary[]; onDone: () => void }) {
  const [app, setApp] = useState(item.application_id ? String(item.application_id) : '')
  const [stage, setStage] = useState<MailStage>(item.stage)
  const [busy, setBusy] = useState(false)

  async function act(go: () => Promise<MailView>, done: string) {
    setBusy(true)
    try {
      await go()
      onDone()
      toast.success(done)
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 py-3">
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
          <SelectTrigger size="sm" className="w-72 max-w-full" aria-label="Application">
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
            {STAGES.map((id) => (
              <SelectItem key={id} value={id}>
                {stageText(id)}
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

/** The dialog's body: mounted only while the dialog is open, so the open applications load then. */
function MailLists({ mail, busy, onChange }: { mail: MailView; busy: boolean; onChange: () => void }) {
  const open = useRefreshable(
    () => getJobs({ status: OPEN, platform: [], min_score: null, q: '', sort: 'updated', page: 1, page_size: 200 }),
    [mail.pending.length],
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

  return (
    <div className="space-y-6">
      <section>
        <div className="flex items-center justify-between gap-2 border-b pb-2">
          <h3 className="font-medium">To confirm</h3>
          <Button size="sm" variant="outline" disabled={busy} onClick={readNow}>
            <RefreshCwIcon /> Read now
          </Button>
        </div>
        <div className="divide-y">
          {mail.pending.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nothing to confirm.</p>}
          {mail.pending.map((item) => (
            <Pending key={item.id} item={item} applications={applications} onDone={onChange} />
          ))}
        </div>
      </section>
      <section>
        <div className="border-b pb-2">
          <h3 className="font-medium">Recent</h3>
          <p className="text-xs text-muted-foreground">Emails linked to an application. A change jobbot made can be undone.</p>
        </div>
        <div className="divide-y">
          {mail.recent.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">None yet.</p>}
          {mail.recent.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-3 py-3">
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
                {item.state === 'changed' ? `→ ${stageText(item.stage)}` : 'Linked'}
              </Badge>
              {item.state === 'changed' && (
                <Button size="sm" variant="ghost" onClick={() => undo(item)}>
                  <Undo2Icon /> Undo
                </Button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

interface Props {
  mail: MailView | null
  busy: boolean // a task is running: Read now would be refused
  onChange: () => void
}

/** Above the Sent table, with Gmail connected: the emails waiting to be confirmed, or a quiet way to the
 * recent ones (to undo a change). Nothing without Gmail: connecting lives in Settings → Sign-ins and Gmail. */
export function MailBanner({ mail, busy, onChange }: Props) {
  const [open, setOpen] = useState(false)
  if (!mail?.account.connected) return null
  const pending = mail.pending.length

  return (
    <>
      {pending > 0 ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-left text-sm text-amber-900 hover:bg-amber-500/10 dark:text-amber-200"
        >
          <MailIcon className="size-4 shrink-0" />
          <span className="font-medium">
            {pending} email{pending === 1 ? '' : 's'} to confirm
          </span>
          <span className="hidden text-amber-900/70 sm:inline dark:text-amber-200/70">jobbot was not sure what they mean</span>
          <ArrowRightIcon className="ml-auto size-4 shrink-0" />
        </button>
      ) : (
        <div className="flex justify-end">
          <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
            <MailIcon /> Emails
          </Button>
        </div>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Emails</DialogTitle>
            <DialogDescription>Reading {mail.account.email}; each run reads new ones.</DialogDescription>
          </DialogHeader>
          <MailLists mail={mail} busy={busy} onChange={onChange} />
        </DialogContent>
      </Dialog>
    </>
  )
}
