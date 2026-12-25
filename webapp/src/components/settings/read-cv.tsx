import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

/** Why a file cannot be read as a CV; null when it can. */
export const notPdf = (file: File): string | null =>
  file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf') ? null : 'Only a PDF can be uploaded. Save it as a PDF, or paste its text.'

/** The box for the text of a CV, for one that is not a PDF. */
export function PasteCv({ busy, onRead, onCancel }: { busy: boolean; onRead: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState('')
  return (
    <div className="mt-2 space-y-2">
      <Textarea autoFocus aria-label="The text of your CV" placeholder="Paste the text of your CV" className="max-h-80" value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={busy || !text.trim()} onClick={() => onRead(text)}>
          Read it
        </Button>
      </div>
    </div>
  )
}
