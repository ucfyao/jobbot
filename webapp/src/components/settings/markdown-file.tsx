import { Loader2Icon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { Markdown } from '@/components/markdown'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import { Outdated } from './as-text'
import { useTextFile } from './use-text-file'

/** The one editor for longer texts; it loads when something is edited. */
export const MarkdownEditor = lazy(() =>
  import('./markdown-editor').then(
    (m) => ({ default: m.MarkdownEditor }),
    () => ({ default: Outdated }),
  ),
)

interface Props {
  id?: string // of the button an empty file shows
  file: string
  label: string // what "Discard your changes to …?" calls it
  placeholder?: string
  example?: string // offered while the file is empty; nothing is saved until the person saves it
  notes?: boolean // a file that holds only its template's notes shows as empty
  required?: boolean // cannot be saved empty
  editing: boolean
  onEditing: (editing: boolean) => void
  onSaved: () => void
  className?: string // of the text as it is read
  tall?: boolean // a whole CV
}

/** A Markdown file: laid out to read, and edited in place. It is long and half-written for a while, so it has a Save button. */
export function MarkdownFile({ id, file, label, placeholder, example, notes, required, editing, onEditing, onSaved, className, tall }: Props) {
  const text = useTextFile(file, label, onSaved, { notes })
  if (!text.loaded) return <Skeleton className="h-20" />

  if (editing)
    return (
      <div className="space-y-2" data-escape="own">
        <Suspense fallback={<Skeleton className="h-40" />}>
          <MarkdownEditor label={label} value={text.text} placeholder={placeholder} onChange={text.setText} tall={tall} />
        </Suspense>
        <div className={cn('flex justify-end gap-2', tall && 'sticky -bottom-4 z-10 -mx-1 border-t bg-card px-1 py-2 lg:-bottom-6')}>
          <Button
            size="sm"
            variant="ghost"
            disabled={text.saving}
            onClick={() => {
              text.reset()
              onEditing(false)
            }}
          >
            Cancel
          </Button>
          <Button size="sm" disabled={text.saving || !text.dirty || (required && !text.text.trim())} onClick={() => void text.save().then((ok) => ok && onEditing(false))}>
            {text.saving && <Loader2Icon className="animate-spin motion-reduce:animate-none" />} Save
          </Button>
        </div>
      </div>
    )

  if (!text.text.trim())
    return (
      <div className="space-y-2">
        <button id={id} type="button" className="min-h-20 w-full cursor-text rounded-lg border border-input px-2.5 py-2 text-left align-top text-sm text-muted-foreground hover:border-ring focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none dark:bg-input/30" onClick={() => onEditing(true)}>
          {placeholder}
        </button>
        {example && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              text.setText(example)
              onEditing(true)
            }}
          >
            Use an example
          </Button>
        )}
      </div>
    )

  return (
    // A click on the text edits it, as a shortcut: the button of the block does the same for the keyboard and a screen reader.
    <div
      className={cn('-mx-2.5 -my-1.5 cursor-text rounded-lg border border-transparent px-2.5 py-1.5 transition-colors hover:border-input pointer-coarse:border-input/60', className)}
      onClick={(e) => {
        if (!(e.target as Element).closest('a') && !window.getSelection()?.toString()) onEditing(true)
      }}
    >
      <Markdown text={text.text} className="prose-h1:mb-2 prose-h1:text-lg prose-h2:mt-4 prose-h2:mb-1.5 prose-h2:text-base prose-h3:mt-3 prose-h3:mb-1 prose-h3:text-sm prose-headings:font-semibold prose-p:my-1.5" />
    </div>
  )
}
