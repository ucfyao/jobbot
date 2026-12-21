import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { JobDetail } from '@/api/types'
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
    <article className="prose prose-sm prose-neutral max-w-3xl min-w-0 wrap-anywhere text-foreground/90 dark:prose-invert prose-headings:text-sm prose-headings:font-semibold [&_li]:my-0.5 [&_p]:whitespace-pre-line [&>:first-child]:mt-0">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{splitHeadings(job.description)}</ReactMarkdown>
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
