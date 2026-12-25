import { ChevronRightIcon, EyeIcon, FileUpIcon, Loader2Icon, PencilIcon, Trash2Icon, UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { deleteMaster, getConfigFile, importCv, masterUrl, saveConfigFile } from '@/api/client'
import type { CvImported, SearchQuery } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { confirmed } from '@/lib/confirm'
import { errorText } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Help, Section } from './form-kit'
import { MarkdownFile } from './markdown-file'

const titleOf = (file: string) => file.slice('masters/'.length, -'.md'.length)

interface Props {
  files: string[] // "masters/main.md", …
  queries: SearchQuery[] // to say which searches use each
  onSaved: () => void
  onContact: (contact: CvImported['contact'], replaced: boolean) => void // the contact details a CV gives
}

/** The person's CVs. Upload always adds one and Replace always replaces one; both are saved at once. */
export function YourCv({ files, queries, onSaved, onContact }: Props) {
  const [reading, setReading] = useState<string | null>(null) // the file being replaced, or 'new'
  const [error, setError] = useState('')
  const [pasted, setPasted] = useState<string | null>(null) // null: the box is closed
  const [open, setOpen] = useState<string | null>(null) // the one whose text shows
  const [editing, setEditing] = useState(false) // the open one
  const [version, setVersion] = useState(0) // a new one reads the open CV again
  const typing = useRef(editing)
  typing.current = editing
  const picker = useRef<HTMLInputElement>(null)
  const replacing = useRef<string | null>(null) // what the file being picked is for
  const busy = reading !== null

  const names = files.map(titleOf)
  const usual = names.includes('main') ? 'main' : names[0] // the same rule as the server's (pipeline/score.py baseline)
  /** Which searches score their jobs with a CV. */
  function usedFor(name: string): string {
    const searches = queries.filter((q) => q.enabled && (names.includes(q.master) ? q.master : usual) === name).map((q) => q.keywords)
    if (name === usual) return ['Default', ...searches].join(' · ')
    return searches.join(' · ') || 'Not used'
  }

  /** A CV was replaced, or put back. What is being typed stays as it is. */
  function changed() {
    if (!typing.current) setVersion((v) => v + 1)
    onSaved()
  }

  function pick(file: string | null) {
    replacing.current = file
    picker.current?.click()
  }

  async function picked(input: HTMLInputElement) {
    const file = input.files?.[0]
    input.value = '' // so that the same file can be picked again
    if (!file) return
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Only a PDF can be uploaded. Save it as a PDF, or paste its text.')
      return
    }
    const old = replacing.current
    if (old && !(await confirmed({ title: `Replace ${titleOf(old)}?`, text: `Its text, with every edit you made, gives way to what ${file.name} says.`, action: 'Replace CV' }))) return
    void read(file, old)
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
      changed()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setReading(null)
    }
  }

  function edit(file: string) {
    setOpen(file)
    setEditing(true)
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
                {reading === file && <Loader2Icon className="size-4 animate-spin text-muted-foreground motion-reduce:animate-none" />}
                <div className="flex shrink-0 items-center">
                  <IconAction label="Preview as a PDF" of={titleOf(file)} icon={<EyeIcon />} href={masterUrl(file)} />
                  <IconAction label="Edit" of={titleOf(file)} icon={<PencilIcon />} disabled={busy || editing} onClick={() => edit(file)} />
                  <IconAction label="Replace with a PDF" of={titleOf(file)} icon={<FileUpIcon />} disabled={busy || (editing && open === file)} onClick={() => pick(file)} />
                  {files.length > 1 && <IconAction label="Delete" of={titleOf(file)} icon={<Trash2Icon />} danger disabled={busy || (editing && open === file)} onClick={() => void remove(file)} />}
                </div>
              </div>
              {open === file && (
                <div className="py-2 sm:pl-4.5">
                  <MarkdownFile key={version} file={file} label={`your CV ${titleOf(file)}`} required placeholder="The text of your CV" editing={editing} onEditing={setEditing} onSaved={onSaved} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <input ref={picker} type="file" accept="application/pdf,.pdf" className="hidden" aria-label="CV as a PDF" onChange={(e) => void picked(e.currentTarget)} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant={files.length > 0 ? 'outline' : 'default'} disabled={busy} onClick={() => pick(null)}>
          {reading === 'new' ? <Loader2Icon className="animate-spin motion-reduce:animate-none" /> : <UploadIcon />}
          {files.length > 0 ? 'Upload another' : 'Upload a CV (PDF)'}
        </Button>
        {pasted === null && (
          <Button variant="ghost" disabled={busy} onClick={() => setPasted('')}>
            Paste the text
          </Button>
        )}
        <Help of="uploading a CV" text="Your CV is sent to the model you use with jobbot, in one call. It is kept as text you can edit." />
        {busy && (
          <span role="status" className="text-sm text-muted-foreground">
            Reading your CV…
          </span>
        )}
      </div>
      {pasted !== null && (
        <div className="mt-2 space-y-2">
          <Textarea autoFocus aria-label="The text of your CV" placeholder="Paste the text of your CV" className="max-h-80" value={pasted} disabled={busy} onChange={(e) => setPasted(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPasted(null)}>
              Cancel
            </Button>
            <Button size="sm" disabled={busy || !pasted.trim()} onClick={() => void read(pasted, null)}>
              Read it
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
    </Section>
  )
}

interface IconActionProps {
  label: string // shown on hover and focus
  of: string // which CV, for a screen reader
  icon: React.ReactNode
  danger?: boolean
  href?: string // opens in a new tab
  disabled?: boolean
  onClick?: () => void
}

function IconAction({ label, of, icon, danger, href, disabled, onClick }: IconActionProps) {
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`${label}: ${of}`} className={cn('text-muted-foreground pointer-coarse:size-11', danger && 'hover:bg-destructive/10 hover:text-destructive')} disabled={disabled} onClick={onClick} asChild={href !== undefined}>
          {href !== undefined ? (
            <a href={href} target="_blank" rel="noreferrer">
              {icon}
            </a>
          ) : (
            icon
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
