import { FileTextIcon, PencilIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { coverUrl } from '@/api/client'
import type { JobDetail } from '@/api/types'
import { EDITABLE } from '@/components/cv-section'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { TODO } from '@/lib/flags'

interface Props {
  job: JobDetail
  editing: boolean
  onEditing: (editing: boolean) => void
  onSave: (text: string) => Promise<boolean>
}

export function CoverSection({ job, editing, onEditing, onSave }: Props) {
  if (editing && job.cover_text !== null) return <CoverEditor text={job.cover_text} onClose={() => onEditing(false)} onSave={onSave} />
  return (
    <div className="max-w-3xl space-y-3">
      <div className="flex min-h-7 items-center justify-end gap-1">
        {TODO.test(job.cover_text ?? '') && EDITABLE.includes(job.status) && <p className="mr-auto text-xs text-muted-foreground">Until the gap is filled in, the letter is left out of the form.</p>}
        {EDITABLE.includes(job.status) && job.cover_text !== null && (
          <Button variant="ghost" size="sm" onClick={() => onEditing(true)}>
            <PencilIcon /> Edit
          </Button>
        )}
        {job.has_cover && (
          <Button variant="ghost" size="sm" asChild>
            <a href={`${coverUrl(job.application_id)}?v=${encodeURIComponent(job.updated_at)}`} target="_blank" rel="noreferrer">
              <FileTextIcon /> PDF
            </a>
          </Button>
        )}
      </div>
      {job.cover_text && (
        <div className="rounded-lg border bg-muted/30 p-5 text-sm leading-relaxed whitespace-pre-wrap">
          {/* The capture keeps the gaps themselves: every odd part is one. */}
          {job.cover_text.split(new RegExp(`(${TODO.source})`, 'i')).map((part, i) =>
            i % 2 ? (
              <mark key={i} className="rounded bg-amber-500/20 px-0.5 text-amber-900 dark:text-amber-200">
                {part}
              </mark>
            ) : (
              part
            ),
          )}
        </div>
      )}
    </div>
  )
}

/** Opens with the first gap selected, so typing replaces it. */
function CoverEditor({ text: saved, onClose, onSave }: { text: string; onClose: () => void; onSave: Props['onSave'] }) {
  const [text, setText] = useState(saved)
  const [saving, setSaving] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: true })
    const gap = TODO.exec(el.value)
    if (gap) {
      el.setSelectionRange(gap.index, gap.index + gap[0].length)
      // The letter can be higher than the pane: scroll to about where the gap is in it, not to its middle.
      const y = (el.offsetHeight * gap.index) / el.value.length
      el.style.scrollMarginTop = `${-y}px`
      el.style.scrollMarginBottom = `${y - el.offsetHeight}px`
    }
    el.scrollIntoView({ block: 'center' })
  }, [])

  async function save() {
    setSaving(true)
    if (await onSave(text)) onClose()
    else setSaving(false)
  }

  return (
    <div className="max-w-3xl overflow-hidden rounded-lg border">
      <Textarea
        ref={ref}
        aria-label="Cover letter text"
        value={text}
        onChange={(e) => setText(e.target.value)}
        className="min-h-72 resize-none rounded-none border-0 px-5 py-4 leading-relaxed shadow-none focus-visible:ring-0"
      />
      <div className="flex items-center gap-2 border-t px-4 py-2">
        <p className="mr-auto text-xs text-muted-foreground">
          {TODO.test(text) ? 'Replace the part in [brackets] with your own words, or delete it.' : 'The PDF is printed again when you save.'}
        </p>
        <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" disabled={saving || !text.trim()} onClick={save}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  )
}
