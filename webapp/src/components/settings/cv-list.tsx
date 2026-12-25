import { Loader2Icon, UploadIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { deleteMaster, getConfigFile, importCv, saveConfigFile } from '@/api/client'
import type { CvImported } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { errorText } from '@/lib/format'
import { useUnsaved } from '@/lib/unsaved'
import { Section } from './form-kit'

const titleOf = (file: string) => file.slice('masters/'.length, -'.md'.length)

interface Props {
  files: string[] // "masters/main.md", …
  onSaved: () => void
  onContact: (contact: CvImported['contact'], replaced: boolean) => void // the contact details a CV gives
  locked: boolean
}

/** The person's CVs. Upload always adds one and Replace always replaces one; both are saved at once. */
export function YourCv({ files, onSaved, onContact, locked }: Props) {
  const [reading, setReading] = useState<string | null>(null) // the file being replaced, or 'new'
  const [error, setError] = useState('')
  const [pasted, setPasted] = useState<string | null>(null) // null: the box is closed
  const [editing, setEditing] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const replacing = useRef<string | null>(null) // what the file being picked is for
  const busy = reading !== null

  function pick(file: string | null) {
    replacing.current = file
    picker.current?.click()
  }

  function picked(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = '' // so that the same file can be picked again
    if (!file) return
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Only a PDF can be uploaded. Save it as a PDF, or paste its text.')
      return
    }
    void read(file, replacing.current)
  }

  async function read(cv: File | string, replace: string | null) {
    setReading(replace ?? 'new')
    setError('')
    try {
      const found = await importCv(cv)
      const file = replace ?? `masters/${found.name}.md`
      const before = replace ? (await getConfigFile(replace)).text : null
      const saved = await saveConfigFile(file, found.markdown)
      setPasted(null)
      const undo = before !== null ? () => saveConfigFile(file, before) : files.length > 0 ? () => deleteMaster(file) : null // the only CV cannot be deleted
      toast.success(before !== null ? `Replaced ${titleOf(file)}` : `Added ${titleOf(file)}`, {
        duration: 10000,
        action: undo ? { label: 'Undo', onClick: () => void change(undo) } : undefined,
      })
      for (const warning of saved.warnings) toast.warning(warning)
      onContact(found.contact, replace !== null)
      onSaved()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setReading(null)
    }
  }

  async function change(work: () => Promise<unknown>) {
    try {
      await work()
      onSaved()
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  async function remove(file: string) {
    await change(async () => {
      const before = (await getConfigFile(file)).text
      await deleteMaster(file)
      toast(`Deleted ${titleOf(file)}`, { duration: 10000, action: { label: 'Undo', onClick: () => void change(() => saveConfigFile(file, before)) } })
    })
  }

  return (
    <div id="your-cv">
      <Section title="Your CV" description="Your experience, skills and education come from here. One is enough for most people; add another for a different kind of role." locked={locked}>
        {files.length > 0 && (
          <ul className="divide-y rounded-lg border">
            {files.map((file) => (
              <li key={file} className="p-2 pl-3">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-auto min-w-0 truncate text-sm font-medium">{titleOf(file)}</span>
                  {reading === file && <Loader2Icon className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />}
                  <Button variant="ghost" size="sm" aria-label={`Edit ${titleOf(file)}`} disabled={busy || editing !== null} onClick={() => setEditing(file)}>
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" aria-label={`Replace ${titleOf(file)} with a PDF`} disabled={busy || editing === file} onClick={() => pick(file)}>
                    Replace
                  </Button>
                  {files.length > 1 && (
                    <Button variant="ghost" size="sm" aria-label={`Delete ${titleOf(file)}`} disabled={busy || editing === file} onClick={() => void remove(file)}>
                      Delete
                    </Button>
                  )}
                </div>
                {editing === file && <EditCv file={file} onClose={() => setEditing(null)} onSaved={onSaved} />}
              </li>
            ))}
          </ul>
        )}

        <input ref={picker} type="file" accept="application/pdf,.pdf" className="hidden" aria-label="CV as a PDF" onChange={(e) => picked(e.currentTarget)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={files.length > 0 ? 'outline' : 'default'} disabled={busy} onClick={() => pick(null)}>
            {reading === 'new' ? <Loader2Icon className="animate-spin motion-reduce:animate-none" /> : <UploadIcon />}
            {files.length > 0 ? 'Upload another CV (PDF)' : 'Upload a CV (PDF)'}
          </Button>
          {pasted === null && (
            <Button variant="ghost" disabled={busy} onClick={() => setPasted('')}>
              or paste the text
            </Button>
          )}
        </div>
        {pasted !== null && (
          <div className="space-y-2">
            <Textarea autoFocus aria-label="The text of your CV" placeholder="Paste the text of your CV" className="max-h-80" value={pasted} disabled={busy} onChange={(e) => setPasted(e.target.value)} />
            <div className="flex gap-2">
              <Button size="sm" disabled={busy || !pasted.trim()} onClick={() => void read(pasted, null)}>
                Read it
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPasted(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
        <p role="status" className="text-sm text-muted-foreground">
          {busy ? 'Reading your CV. You can go on filling in the rest.' : 'Your CV is sent to the model you use with jobbot, in one call.'}
        </p>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </Section>
    </div>
  )
}

/** One CV as text, with its own Save: it opens in place. */
function EditCv({ file, onClose, onSaved }: { file: string; onClose: () => void; onSaved: () => void }) {
  const [saved, setSaved] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  useUnsaved(`your CV ${titleOf(file)}`, saved !== null && text !== saved)

  useEffect(() => {
    let live = true
    getConfigFile(file)
      .then((read) => {
        if (!live) return
        setSaved(read.text)
        setText(read.text)
      })
      .catch((e) => toast.error(errorText(e)))
    return () => {
      live = false
    }
  }, [file])

  async function save() {
    setSaving(true)
    try {
      const result = await saveConfigFile(file, text)
      toast.success('Saved', { id: 'settings-saved' })
      for (const warning of result.warnings) toast.warning(warning)
      onSaved()
      onClose()
    } catch (e) {
      toast.error(errorText(e))
      setSaving(false)
    }
  }

  return (
    <div className="space-y-2 py-2">
      <Textarea aria-label={`Text of ${titleOf(file)}`} className="max-h-[60vh] min-h-60 font-mono text-[13px]" disabled={saved === null} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex gap-2">
        <Button size="sm" disabled={saving || saved === null || text === saved || !text.trim()} onClick={() => void save()}>
          {saving && <Loader2Icon className="animate-spin motion-reduce:animate-none" />} Save this CV
        </Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
