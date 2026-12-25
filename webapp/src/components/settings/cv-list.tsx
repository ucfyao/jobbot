import { ChevronRightIcon, ExternalLinkIcon, Loader2Icon, PencilIcon, PlusIcon, Trash2Icon, UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { deleteMaster, getConfigFile, importCv, masterUrl, saveConfigFile } from '@/api/client'
import type { CvImported, SearchQuery } from '@/api/types'
import { CvPage } from '@/components/cv-view'
import { Button } from '@/components/ui/button'
import { confirmed } from '@/lib/confirm'
import { errorText } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Help, Section } from './form-kit'
import { IconAction } from './icon-action'
import { MarkdownFile } from './markdown-file'
import { notPdf, PasteCv } from './read-cv'

/** A short number for a text, for an address that changes with it but does not hold it. */
const stamp = (text: string) => [...text].reduce((n, c) => (n * 31 + (c.codePointAt(0) ?? 0)) >>> 0, 0)
const titleOf = (file: string) => file.slice('masters/'.length, -'.md'.length)

interface Props {
  files: string[] // "masters/main.md", …
  queries: SearchQuery[] // to say which searches use each
  who: string // the contact details under the name on each
  onSaved: () => void
  onContact: (contact: CvImported['contact']) => void // the contact details a CV gives
}

/** The person's CVs. Upload always adds one, saved at once. */
export function YourCv({ files, queries, who, onSaved, onContact }: Props) {
  const [busy, setBusy] = useState(false) // a CV is being read
  const [error, setError] = useState('')
  const [over, setOver] = useState(false) // a file is held above the block
  const [pasting, setPasting] = useState(false)
  const [open, setOpen] = useState<string | null>(null) // the one that shows
  const [editing, setEditing] = useState(false) // the open one
  const [version, setVersion] = useState(0) // a new one lays the open CV out again
  const picker = useRef<HTMLInputElement>(null)

  const names = files.map(titleOf)
  const usual = names.includes('main') ? 'main' : names[0] // the same rule as the server's (pipeline/score.py baseline)
  /** Which searches score their jobs with a CV. */
  function usedFor(name: string): string {
    const searches = queries.filter((q) => q.enabled && (names.includes(q.master) ? q.master : usual) === name).map((q) => q.keywords)
    if (name === usual) return ['Default', ...searches].join(' · ')
    return searches.join(' · ') || 'Not used'
  }

  /** The PDF of a CV; a new address after every change, or the old one would show. */
  const pdf = (file: string) => `${masterUrl(file)}&v=${version}-${stamp(who)}`

  function edit(file: string) {
    setOpen(file)
    setEditing(true)
  }

  /** The text of a CV changed. */
  function changed() {
    setVersion((v) => v + 1)
    onSaved()
  }

  function picked(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = '' // so that the same file can be picked again
    add(file)
  }

  /** Adds a file that was picked or dropped. */
  function add(file: File | undefined) {
    if (!file) return
    const wrong = notPdf(file)
    if (wrong) return setError(wrong)
    void read(file)
  }

  async function read(cv: File | string) {
    setBusy(true)
    setError('')
    try {
      const found = await importCv(cv)
      const file = `masters/${found.name}.md`
      const saved = await saveConfigFile(file, found.markdown)
      setPasting(false)
      const undo = files.length > 0 ? () => deleteMaster(file) : null // the only CV cannot be deleted
      toast.success(`Added ${titleOf(file)}`, {
        duration: 10000,
        action: undo ? { label: 'Undo', onClick: () => void change(undo) } : undefined,
      })
      for (const warning of saved.warnings) toast.warning(warning)
      onContact(found.contact)
      changed()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function change(work: () => Promise<unknown>) {
    try {
      await work()
      changed()
    } catch (e) {
      toast.error(errorText(e))
    }
  }

  async function remove(file: string) {
    const used = queries.some((q) => q.master === titleOf(file))
    if (!(await confirmed({ title: `Delete ${titleOf(file)}?`, text: used ? 'The searches that use it go back to your default CV.' : 'jobbot no longer writes CVs from it. CVs already written stay.', action: 'Delete CV' }))) return
    await change(async () => {
      const before = (await getConfigFile(file)).text
      await deleteMaster(file)
      toast(`Deleted ${titleOf(file)}`, { duration: 10000, action: { label: 'Undo', onClick: () => void change(() => saveConfigFile(file, before)) } })
    })
  }

  return (
    <div
      className={cn('rounded-xl', over && 'ring-2 ring-ring')}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(!busy)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setOver(false)
        if (!busy) add(e.dataTransfer.files[0])
      }}
    >
      <Section id="your-cv" title="Your CV" file="masters/" description="Your experience, skills and education come from here. Add another for a different kind of role.">
        {files.length > 0 && (
          <ul className="divide-y">
            {files.map((file) => (
              <li key={file}>
                <div className="flex min-h-9 items-center gap-2 rounded-md has-[>[aria-expanded]:enabled:hover]:bg-muted/50">
                  <button
                    type="button"
                    aria-expanded={open === file}
                    disabled={editing}
                    className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-md text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-default pointer-coarse:min-h-11"
                    onClick={() => setOpen(open === file ? null : file)}
                  >
                    <ChevronRightIcon className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', open === file && 'rotate-90')} />
                    <span className="flex min-w-0 flex-1 gap-x-2 max-sm:flex-col max-sm:py-1.5 sm:items-center">
                      <span className="truncate text-sm font-medium sm:shrink-0">{titleOf(file)}</span>
                      <span className="min-w-0 truncate text-xs text-muted-foreground">{usedFor(titleOf(file))}</span>
                    </span>
                  </button>
                  <div className="flex shrink-0 items-center">
                    <IconAction label="Edit" of={titleOf(file)} icon={<PencilIcon />} disabled={busy || editing} onClick={() => edit(file)} />
                    <IconAction label="Full size" of={titleOf(file)} icon={<ExternalLinkIcon />} href={pdf(file)} />
                    {files.length > 1 && <IconAction label="Delete" of={titleOf(file)} icon={<Trash2Icon />} danger disabled={busy || (editing && open === file)} onClick={() => void remove(file)} />}
                  </div>
                </div>
                {open === file && (
                  <div className="pt-1 pb-2 sm:pl-4.5">
                    {editing ? (
                      <MarkdownFile tall file={file} label={`your CV ${titleOf(file)}`} required placeholder="The text of your CV" editing={editing} onEditing={setEditing} onSaved={changed} />
                    ) : (
                      <CvPage title={`Your CV ${titleOf(file)}`} src={pdf(file)} />
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        <input ref={picker} type="file" accept="application/pdf,.pdf" className="hidden" aria-label="CV as a PDF" onChange={(e) => void picked(e.currentTarget)} />
        {files.length === 0 && <p className="max-w-prose text-sm">Start here: jobbot also fills in your name, email, phone, links and city below from it, for you to check.</p>}
        <div className={cn('flex flex-wrap items-center', files.length > 0 ? 'border-t pt-1' : 'mt-2 gap-2')}>
          <Button variant={files.length > 0 ? 'ghost' : 'default'} className={cn(files.length > 0 && '-ml-2 text-muted-foreground')} disabled={busy} onClick={() => picker.current?.click()}>
            {busy ? <Loader2Icon className="animate-spin motion-reduce:animate-none" /> : files.length > 0 ? <PlusIcon /> : <UploadIcon />}
            {files.length > 0 ? 'Add a CV (PDF)' : 'Upload a CV (PDF)'}
          </Button>
          {!pasting && (
            <Button variant="ghost" className="text-muted-foreground" disabled={busy} onClick={() => setPasting(true)}>
              Paste the text
            </Button>
          )}
          <Help of="uploading a CV" text="Choose a PDF, or drop it on this block. Your CV is sent to the model you use with jobbot, in one call. It is kept as text you can edit, and the contact details it gives go in the empty fields below, for you to check." />
          {busy && (
            <span role="status" className="text-sm text-muted-foreground">
              Reading your CV…
            </span>
          )}
        </div>
        {pasting && <PasteCv busy={busy} onRead={(text) => void read(text)} onCancel={() => setPasting(false)} />}
        {error && (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        )}
      </Section>
    </div>
  )
}
