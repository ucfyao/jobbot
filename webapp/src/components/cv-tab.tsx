import { ExternalLinkIcon, PencilIcon, RefreshCwIcon } from 'lucide-react'
import { useState } from 'react'
import { cvUrl } from '@/api/client'
import type { JobDetail, Status } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

// The server's rules: a CV can be edited until a form is being filled, and redrafted before it is sent.
const EDITABLE: Status[] = ['drafted', 'ready', 'needs_manual', 'blocked']
const REDRAFTABLE: Status[] = ['drafted', 'ready']

interface Props {
  job: JobDetail
  busy: boolean // a run is going: a redraft would have to wait
  onSave: (text: string) => Promise<boolean>
  onRedraft: (master: string, requests: string) => Promise<boolean>
}

export function CvTab({ job, busy, onSave, onRedraft }: Props) {
  const [text, setText] = useState<string | null>(null) // the text being edited, or null
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false)
  const canEdit = EDITABLE.includes(job.status) && job.cv_text !== null
  const canRedraft = REDRAFTABLE.includes(job.status)

  async function save() {
    if (text === null) return
    setSaving(true)
    if (await onSave(text)) setText(null)
    setSaving(false)
  }

  if (text !== null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <Textarea
          aria-label="CV text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-0 flex-1 resize-none rounded-none border-0 px-6 py-4 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-0"
        />
        <div className="flex items-center gap-2 border-t px-6 py-2">
          <p className="mr-auto text-xs text-muted-foreground">Keep the header lines first and the section titles (SUMMARY, EXPERIENCE…) in capitals.</p>
          <Button variant="ghost" size="sm" disabled={saving} onClick={() => setText(null)}>
            Cancel
          </Button>
          <Button size="sm" disabled={saving || !text.trim()} onClick={save}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </div>
    )
  }

  // A new version of the PDF after every change: the URL alone would show the cached one.
  const src = `${cvUrl(job.application_id)}?v=${encodeURIComponent(job.updated_at)}`
  return (
    <>
      <iframe title="Tailored CV" src={`${src}#view=FitH&navpanes=0`} className="min-h-0 w-full flex-1 border-0 bg-muted" />
      <div className="flex items-center gap-1 border-t px-6 py-2">
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => setText(job.cv_text)}>
            <PencilIcon /> Edit
          </Button>
        )}
        {canRedraft && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => setAsking(true)}>
            <RefreshCwIcon /> Regenerate
          </Button>
        )}
        <Button variant="ghost" size="sm" className="ml-auto" asChild>
          <a href={src} target="_blank" rel="noreferrer">
            Open in a new tab <ExternalLinkIcon />
          </a>
        </Button>
      </div>
      <RedraftDialog key={job.application_id} job={job} open={asking} onOpenChange={setAsking} onRedraft={onRedraft} />
    </>
  )
}

function RedraftDialog({
  job,
  open,
  onOpenChange,
  onRedraft,
}: {
  job: JobDetail
  open: boolean
  onOpenChange: (open: boolean) => void
  onRedraft: Props['onRedraft']
}) {
  const [master, setMaster] = useState(job.masters.includes(job.master) ? job.master : (job.masters[0] ?? ''))
  const [requests, setRequests] = useState('')
  const [starting, setStarting] = useState(false)

  async function start() {
    setStarting(true)
    if (await onRedraft(master, requests.trim())) {
      setRequests('')
      onOpenChange(false)
    }
    setStarting(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Regenerate the CV</DialogTitle>
          <DialogDescription>
            jobbot tailors it again and checks it as before, in about two model calls.
            {job.status === 'ready' && ' It goes back to To review, and gets a new cover letter when you mark it ready.'}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {job.masters.length > 1 && (
            <div className="space-y-2">
              <Label htmlFor="redraft-master">Start from</Label>
              <Select value={master} onValueChange={setMaster}>
                <SelectTrigger id="redraft-master" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {job.masters.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                      {name === job.master && <span className="text-muted-foreground"> (current)</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="redraft-requests">What should change? (optional)</Label>
            <Textarea
              id="redraft-requests"
              rows={3}
              placeholder="Leave out the payments line in the summary. Put the billing project first."
              value={requests}
              onChange={(e) => setRequests(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Asked within the usual rules: it will not invent experience.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={starting} onClick={start}>
            Regenerate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
