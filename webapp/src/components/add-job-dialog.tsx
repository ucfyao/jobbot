import { Loader2Icon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ApiError, addJob, startRun } from '@/api/client'
import type { AddJob } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { errorText } from '@/lib/format'

const EMPTY: AddJob = { url: '', text: '', title: '', company: '', location: '' }

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded: (applicationId: number | null) => void
}

/** A posting from email, a referral or social media: a link jobbot reads, or the pasted description. */
export function AddJobDialog({ open, onOpenChange, onAdded }: Props) {
  const [job, setJob] = useState<AddJob>(EMPTY)
  const [details, setDetails] = useState(false) // asking for title and company
  const [busy, setBusy] = useState(false)
  const set = (change: Partial<AddJob>) => setJob((current) => ({ ...current, ...change }))

  function close(next: boolean) {
    onOpenChange(next)
    if (!next) {
      setJob(EMPTY)
      setDetails(false)
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      const added = await addJob(job)
      close(false)
      onAdded(added.application_id)
      if (!added.created) toast.info(`Already in the list: ${added.title} at ${added.company}`, { description: added.note })
      else
        toast.success(`Added ${added.title} at ${added.company}`, {
          description: 'It is scored on the next run.',
          action: {
            label: 'Score now',
            onClick: () => startRun(['read_postings', 'score_jobs']).catch((error) => toast.error(errorText(error))),
          },
        })
    } catch (error) {
      if (error instanceof ApiError && error.needsDetails) {
        setDetails(true)
        toast.info('jobbot cannot read that page: add the title and company')
      } else toast.error(errorText(error))
    } finally {
      setBusy(false)
    }
  }

  const ready = (job.url.trim() || job.text.trim()) && (!details || (job.title.trim() && job.company.trim()))

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>Add a job</DialogTitle>
            <DialogDescription>
              From an email, a referral or a post. LinkedIn, Greenhouse, Lever, Ashby and Workday links are read in full; for anything else, add the
              title and company.
            </DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="add-url">Link</FieldLabel>
              <Input id="add-url" type="url" autoFocus placeholder="https://…" value={job.url} onChange={(e) => set({ url: e.target.value })} />
            </Field>
            {details && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="add-title">Title</FieldLabel>
                  <Input id="add-title" value={job.title} onChange={(e) => set({ title: e.target.value })} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="add-company">Company</FieldLabel>
                  <Input id="add-company" value={job.company} onChange={(e) => set({ company: e.target.value })} />
                </Field>
                <Field className="sm:col-span-2">
                  <FieldLabel htmlFor="add-location">Location</FieldLabel>
                  <Input id="add-location" placeholder="optional" value={job.location} onChange={(e) => set({ location: e.target.value })} />
                </Field>
              </div>
            )}
            <Field>
              <FieldLabel htmlFor="add-text">Description</FieldLabel>
              <Textarea
                id="add-text"
                rows={5}
                className="max-h-64"
                placeholder="Optional with a readable link; paste it for anything else."
                value={job.text}
                onChange={(e) => {
                  set({ text: e.target.value })
                  if (e.target.value.trim()) setDetails(true)
                }}
              />
              <FieldDescription>Scoring and tailoring work from this text.</FieldDescription>
            </Field>
          </FieldGroup>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || busy}>
              {busy && <Loader2Icon className="animate-spin" />} Add
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
