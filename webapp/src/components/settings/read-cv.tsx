import { Loader2Icon, UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { TOUCH } from './form-kit'

/** Why a file cannot be read as a CV; null when it can. */
export const notPdf = (file: File): string | null =>
  file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf') ? null : 'Only a PDF can be uploaded. Save it as a PDF, or paste its text.'

/** Said where a PDF would go in, when Codex is the one to read it. */
export const NO_PDF = 'Codex cannot read a PDF: paste the text of your CV.'

/** What an element needs to take a file dropped on it. */
export function dropTarget(setOver: (over: boolean) => void, busy: boolean, onFile: (file: File | undefined) => void) {
  const hasFile = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')
  return {
    onDragOver: (e: React.DragEvent) => {
      if (!hasFile(e)) return
      e.preventDefault()
      setOver(!busy)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasFile(e)) return
      e.preventDefault()
      e.stopPropagation() // the dialog is inside the block, which takes files too
      setOver(false)
      if (!busy) onFile(e.dataTransfer.files[0])
    },
  }
}

interface Props {
  open: boolean
  noPdf: boolean
  onOpenChange: (open: boolean) => void
  busy: boolean // a CV is being read; it goes on when this is closed
  error: string
  onFile: (file: File | undefined) => void
  onText: (text: string) => void
  onClosed: () => void // it is gone: the focus can go elsewhere
}

/** Adds a CV: a PDF dropped or chosen, which is read at once, or its text. */
export function AddCvDialog({ open, onOpenChange, onClosed, ...form }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('sm:max-w-lg', TOUCH)} onCloseAutoFocus={onClosed}>
        <DialogHeader>
          <DialogTitle>Add a CV</DialogTitle>
          <DialogDescription>It is sent to your model, in one call, and fills in the details that are still empty.</DialogDescription>
        </DialogHeader>
        <AddCv {...form} onCancel={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function AddCv({ noPdf, busy, error, onFile, onText, onCancel }: Pick<Props, 'noPdf' | 'busy' | 'error' | 'onFile' | 'onText'> & { onCancel: () => void }) {
  const [text, setText] = useState('')
  const [over, setOver] = useState(false) // a file is held above the box
  const picker = useRef<HTMLInputElement>(null)
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        onText(text)
      }}
    >
      {noPdf ? (
        <p role="status" className="flex items-center gap-2 text-sm">
          {busy && <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />}
          {busy ? 'Reading your CV…' : NO_PDF}
        </p>
      ) : (
        <div
          role="group"
          aria-label="CV as a PDF"
          className={cn('flex flex-col items-center gap-3 rounded-lg border border-dashed border-foreground/30 px-4 py-6 text-sm text-muted-foreground transition-colors', over && 'border-ring bg-muted')}
          {...dropTarget(setOver, busy, onFile)}
        >
          <span role="status" className="flex items-center gap-2">
            {busy && <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />}
            {busy ? 'Reading your CV…' : 'Drop a PDF here'}
          </span>
          <input
            ref={picker}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            aria-label="Choose a PDF"
            onChange={(e) => {
              const file = e.currentTarget.files?.[0]
              e.currentTarget.value = '' // so that the same file can be picked again
              onFile(file)
            }}
          />
          <Button type="button" variant="outline" className="text-foreground" disabled={busy} onClick={() => picker.current?.click()}>
            <UploadIcon /> Choose a PDF
          </Button>
        </div>
      )}
      <Textarea aria-label="The text of your CV" placeholder={noPdf ? 'The text of your CV' : 'Or paste the text of your CV'} rows={5} className="max-h-64" value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onCancel}>
          {busy ? 'Close' : 'Cancel'}
        </Button>
        <Button type="submit" disabled={busy || !text.trim()}>
          Add the text
        </Button>
      </DialogFooter>
    </form>
  )
}
