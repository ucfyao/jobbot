import { Loader2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import { importCv } from '@/api/client'
import type { CvImported } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { errorText } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Help } from './form-kit'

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

interface FillProps {
  onContact: (contact: CvImported['contact']) => void
}

/** The quick way through empty details: a CV gives most of them. It adds none to the CVs there are. */
export function FillFromCv({ onContact }: FillProps) {
  const [busy, setBusy] = useState(false)
  const [over, setOver] = useState(false) // a file is held above it
  const [pasting, setPasting] = useState(false)
  const [error, setError] = useState('')
  const picker = useRef<HTMLInputElement>(null)

  async function read(cv: File | string) {
    const wrong = typeof cv === 'string' ? null : notPdf(cv)
    if (wrong) return setError(wrong)
    setBusy(true)
    setError('')
    try {
      onContact((await importCv(cv)).contact)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="group"
      aria-label="Fill the empty fields from a CV"
      className={cn('mb-3 rounded-lg bg-muted/50 px-3 py-1.5 text-sm transition-colors', over && 'bg-muted ring-2 ring-ring')}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(!busy)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const file = e.dataTransfer.files[0]
        if (file && !busy) void read(file)
      }}
    >
      <input
        ref={picker}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        aria-label="CV to fill in your details from"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = '' // so that the same file can be picked again
          if (file) void read(file)
        }}
      />
      <div className="flex flex-wrap items-center">
        <span role="status" className="mr-2 flex items-center gap-1.5 text-muted-foreground">
          {busy && <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />}
          {busy ? 'Reading your CV…' : over ? 'Drop the PDF here' : 'Fill the empty fields from a CV'}
        </span>
        <Button id="fill-from-cv" variant="ghost" className="max-sm:-ml-2" disabled={busy} onClick={() => picker.current?.click()}>
          Choose a PDF
        </Button>
        {!pasting && (
          <Button variant="ghost" disabled={busy} onClick={() => setPasting(true)}>
            Paste the text
          </Button>
        )}
        <Help
          of="filling in from a CV"
          text="Choose a PDF or drop it here. It is sent to the model you use with jobbot, in one call. Your name, email, phone, links and city are filled in for you to check, and nothing is saved before you save it. Your CVs above stay as they are."
        />
      </div>
      {pasting && <PasteCv busy={busy} onRead={(text) => void read(text)} onCancel={() => setPasting(false)} />}
      {error && (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
