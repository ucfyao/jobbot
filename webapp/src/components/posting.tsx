import { useState } from 'react'
import type { JobDetail } from '@/api/types'
import { Markdown } from '@/components/markdown'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { splitHeadings } from '@/lib/format'

interface Props {
  job: JobDetail
  onSave: (text: string) => Promise<void> // a pasted description
}

/** The posting. Descriptions are Markdown from the job sites; a pasted one keeps its line breaks. */
export function Posting({ job, onSave }: Props) {
  if (!job.description) return job.enriched ? <PasteDescription onSave={onSave} /> : <div className="text-sm text-muted-foreground">No description yet: the next run reads it from the posting.</div>
  return (
    <article>
      <Markdown text={splitHeadings(job.description)} className="max-w-3xl prose-headings:text-sm prose-headings:font-semibold" />
    </article>
  )
}

/** For a job jobbot could not read: scoring needs a description, so the person pastes it. */
function PasteDescription({ onSave }: Pick<Props, 'onSave'>) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    await onSave(text.trim())
    setBusy(false)
  }
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">jobbot could not read this posting, so it is not scored. Paste the description from the posting.</p>
      <Textarea aria-label="Job description" rows={6} className="max-h-72" value={text} onChange={(e) => setText(e.target.value)} />
      <Button size="sm" disabled={busy || !text.trim()} onClick={save}>
        Save description
      </Button>
    </div>
  )
}
