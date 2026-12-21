import { ExternalLinkIcon, PencilIcon, RefreshCwIcon } from 'lucide-react'
import { useState } from 'react'
import { cvUrl } from '@/api/client'
import type { JobDetail, Status } from '@/api/types'
import { SectionTitle } from '@/components/section-title'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

// The server's rules: a CV or cover letter can be edited until a form is being filled, and redrafted before it is sent.
export const EDITABLE: Status[] = ['drafted', 'ready', 'needs_manual', 'blocked']
const REDRAFTABLE: Status[] = ['drafted', 'ready']

// Beside the job description it fills its column. Above it, it is narrower than the page: the PDF scrolls by itself,
// so the margin beside it scrolls the page.
const SECTION = 'flex min-w-0 max-w-3xl flex-col gap-2 @4xl:max-w-none'

interface Props {
  job: JobDetail
  busy: boolean // a run is going: a redraft would have to wait
  onSave: (text: string) => Promise<boolean>
  onRedraft: (master: string, requests: string) => Promise<boolean>
}

export function CvSection({ job, busy, onSave, onRedraft }: Props) {
  const [text, setText] = useState<string | null>(null) // the text being edited, or null
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false) // the Regenerate form is open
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
      <section className={SECTION}>
        <SectionTitle title="CV" />
        <div className="flex flex-1 flex-col overflow-hidden rounded-lg border">
          <Textarea
            aria-label="CV text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="field-sizing-fixed h-[70vh] flex-1 resize-none rounded-none border-0 px-4 py-3 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-0 @4xl:h-auto @4xl:min-h-96"
          />
          <div className="flex items-center gap-2 border-t px-4 py-2">
            <p className="mr-auto text-xs text-muted-foreground">Keep the header lines first and the section titles (SUMMARY, EXPERIENCE…) in capitals.</p>
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => setText(null)}>
              Cancel
            </Button>
            <Button size="sm" disabled={saving || !text.trim()} onClick={save}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </div>
      </section>
    )
  }

  // A new version of the PDF after every change: the URL alone would show the cached one.
  const src = `${cvUrl(job.application_id)}?v=${encodeURIComponent(job.updated_at)}`
  return (
    <section className={SECTION}>
      <SectionTitle title="CV">
        {canEdit && (
          <Button variant="outline" size="sm" onClick={() => setText(job.cv_text)}>
            <PencilIcon /> Edit
          </Button>
        )}
        {canRedraft && (
          <Button variant="outline" size="sm" aria-expanded={asking} disabled={busy} onClick={() => setAsking(!asking)}>
            <RefreshCwIcon /> Regenerate
          </Button>
        )}
        <Button variant="ghost" size="sm" className="ml-auto" asChild>
          <a href={src} target="_blank" rel="noreferrer">
            Open in a new tab <ExternalLinkIcon />
          </a>
        </Button>
      </SectionTitle>
      {asking && canRedraft && <RedraftForm job={job} busy={busy} onClose={() => setAsking(false)} onRedraft={onRedraft} />}
      <iframe title="Tailored CV" src={`${src}#view=FitH&navpanes=0`} className="h-[70vh] w-full rounded-lg border bg-muted @4xl:h-auto @4xl:min-h-96 @4xl:flex-1" />
    </section>
  )
}

/** Opens in place, above the CV it changes. */
function RedraftForm({ job, busy, onClose, onRedraft }: { job: JobDetail; busy: boolean; onClose: () => void; onRedraft: Props['onRedraft'] }) {
  const [master, setMaster] = useState(job.masters.includes(job.master) ? job.master : (job.masters[0] ?? ''))
  const [requests, setRequests] = useState('')
  const [starting, setStarting] = useState(false)

  async function start() {
    setStarting(true)
    if (await onRedraft(master, requests.trim())) {
      onClose()
      return
    }
    setStarting(false)
  }

  return (
    <div className="space-y-4 rounded-lg border bg-muted/30 p-4">
      <p className="text-sm text-muted-foreground">
        jobbot tailors it again and checks it as before, in about two model calls.
        {job.status === 'ready' && ' It goes back to To review, and gets a new cover letter when you mark it ready.'}
      </p>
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
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy || starting} onClick={start}>
          Regenerate
        </Button>
      </div>
    </div>
  )
}
