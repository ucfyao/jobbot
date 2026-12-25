import { CodeXmlIcon, RefreshCwIcon } from 'lucide-react'
import { lazy, Suspense } from 'react'
import type { FormFile } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'
import type { FileEditorProps } from './file-editor'
import { type Fold, Section } from './form-kit'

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
  id: string
  title: string
  description?: string
  file: FormFile
  broken?: boolean // the file does not load: only its text can be shown
  open: boolean // shown as text
  locked: boolean // another block is open as text
  fold?: Fold
  action?: React.ReactNode
  onToggle: () => void
  onClose: () => void
  onSaved: () => void
  children?: React.ReactNode
}

/** The block of a file: its form, which turns into the text of the file in place. */
export function FileSection({ id, title, description, file, broken = false, open, locked, fold, action, onToggle, onClose, onSaved, children }: FileSectionProps) {
  const text = broken || open
  return (
    <Section
      id={id}
      title={title}
      description={text ? file : description}
      locked={locked}
      fold={text ? undefined : fold}
      action={
        !broken && (
          <div className="flex items-center gap-1">
            {!text && action}
            <TextToggle of={title} on={open} onClick={onToggle} />
          </div>
        )
      }
    >
      {text ? <FileText file={file} at="" onSaved={onSaved} onClose={broken ? undefined : onClose} /> : children}
    </Section>
  )
}
