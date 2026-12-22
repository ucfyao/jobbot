import { ExternalLinkIcon, PencilIcon, RefreshCwIcon } from 'lucide-react'
import { useState } from 'react'
import { cvUrl } from '@/api/client'
import type { JobDetail } from '@/api/types'
import { UnsavedNote } from '@/components/unsaved-note'
import { SectionTitle } from '@/components/section-title'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useDraft } from '@/lib/drafts'


// It fills its column, which has the job beside it when there is room.
const SECTION = 'flex min-w-0 max-w-3xl flex-1 flex-col gap-2 @4xl:max-w-none'

interface Props {
  job: JobDetail
  busy: boolean // a run is going: a redraft would have to wait
  onSave: (text: string) => Promise<boolean>
  onRedraft: (master: string, requests: string) => Promise<boolean>
}

export function CvSection({ job, busy, onSave, onRedraft }: Props) {
  const draft = useDraft(job.application_id, 'cv', job.cv_text ?? '')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [asking, setAsking] = useState(false) // the Regenerate form is open
  const canEdit = job.can_edit && job.cv_text !== null
  const canRedraft = job.can_redraft

  async function save() {
    setSaving(true)
    if (await onSave(draft.text)) close()
    setSaving(false)
  }

  function close() {
    draft.drop()
    setEditing(false)
  }

  if (canEdit && (editing || draft.dirty)) {
    return (
      <section className={SECTION}>
        <div className="flex flex-1 flex-col overflow-hidden rounded-lg border">
          <Textarea
            aria-label="CV text"
            autoFocus={editing}
            value={draft.text}
            onChange={(e) => draft.change(e.target.value)}
            className="field-sizing-fixed h-[70vh] flex-1 resize-none rounded-none border-0 px-4 py-3 font-mono text-xs leading-relaxed shadow-none focus-visible:ring-0 lg:h-auto lg:min-h-96"
          />
          <div className="flex items-center gap-2 border-t px-4 py-2">
            <UnsavedNote draft={draft} what="CV" otherwise="Keep the header lines first and the section titles (SUMMARY, EXPERIENCE…) in capitals." />
            <Button variant="ghost" size="sm" disabled={saving} onClick={close}>
              {draft.dirty ? 'Discard changes' : 'Cancel'}
            </Button>
            <Button size="sm" disabled={saving || !draft.text.trim()} onClick={save}>
              {saving ? 'Saving…' : 'Save CV'}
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
      <SectionTitle>
        <span className="mr-auto text-sm font-semibold text-foreground normal-case">Your CV for this job</span>
        {canEdit && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <PencilIcon /> Edit
          </Button>
        )}
        {canRedraft && (
          <Button variant="ghost" size="sm" aria-expanded={asking} disabled={busy} onClick={() => setAsking(!asking)}>
            <RefreshCwIcon /> Regenerate
          </Button>
        )}
        <Button variant="ghost" size="sm" asChild>
          <a href={src} target="_blank" rel="noreferrer">
            Full size <ExternalLinkIcon />
          </a>
        </Button>
      </SectionTitle>
      {asking && canRedraft && <RedraftForm job={job} busy={busy} onClose={() => setAsking(false)} onRedraft={onRedraft} />}
      <iframe title="Tailored CV" src={`${src}#view=FitH&navpanes=0`} className="h-[70vh] w-full rounded-lg border bg-muted lg:h-auto lg:min-h-96 lg:flex-1" />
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
        {job.status === 'ready' && ' It goes back to Matched, and gets a new cover letter when you say Apply.'}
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
