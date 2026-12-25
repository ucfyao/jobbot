import { CodeXmlIcon, RefreshCwIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import type { FormFile } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type { FileEditorProps } from './file-editor'
import { Section } from './form-kit'

// The editor (CodeMirror) loads only when a file is opened. A tab opened before an update asks for a file the
// update removed: say so, as a failed load would otherwise take the whole page down.
const Editor = lazy(() =>
  import('./file-editor').then(
    (m) => ({ default: m.FileEditor }),
    () => ({ default: Outdated }),
  ),
)

function Outdated() {
  return (
    <Alert>
      <RefreshCwIcon />
      <AlertTitle>The editor did not load</AlertTitle>
      <AlertDescription>
        <p>jobbot was probably updated after you opened this page. Reload to get the new version.</p>
        <Button size="sm" className="mt-2" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </AlertDescription>
    </Alert>
  )
}

/** The file behind a form, as text. */
export function FileText(props: FileEditorProps) {
  return (
    <Suspense fallback={<Skeleton className="h-80" />}>
      <Editor key={props.file} {...props} />
    </Suspense>
  )
}

/** The one mark for "edit this as text", wherever a form has a file behind it. */
export function TextToggle({ of, on = false, onClick }: { of: string; on?: boolean; onClick: () => void }) {
  return (
    <Button variant="ghost" size="icon-sm" aria-label={`Edit ${of} as text`} title={on ? 'Back to the form' : 'Edit as text'} aria-pressed={on} className={cn('pointer-coarse:size-11', on ? 'bg-muted' : 'text-muted-foreground')} onClick={onClick}>
      <CodeXmlIcon />
    </Button>
  )
}

interface FileSectionProps {
  title: string
  description?: string
  file: FormFile
  at: string // where in the file this block is
  broken?: boolean // the file does not load: only its text can be shown
  open: boolean // shown as text
  locked: boolean // another block is open as text
  onToggle: () => void
  onClose: () => void
  onSaved: () => void
  children: React.ReactNode
}

/** A block of a form that turns into the text of its file, in place. */
export function FileSection({ title, description, file, at, broken = false, open, locked, onToggle, onClose, onSaved, children }: FileSectionProps) {
  const text = broken || open
  return (
    <Section title={title} description={text ? file : description} locked={locked} action={!broken && <TextToggle of={title} on={open} onClick={onToggle} />}>
      {text ? <FileText file={file} at={at} onSaved={onSaved} onClose={broken ? undefined : onClose} /> : children}
    </Section>
  )
}
