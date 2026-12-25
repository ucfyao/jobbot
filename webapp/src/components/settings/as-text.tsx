import { CodeXmlIcon, RefreshCwIcon } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import type { FormFile } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { leave } from '@/lib/unsaved'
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
  id: string
  title: string
  description?: string
  file: FormFile
  broken: boolean // the file does not load: only its text can be shown
  action?: React.ReactNode
  inside?: (name: string) => boolean // the unsaved edits its form holds, by name
  onSaved: () => void
  children?: React.ReactNode
}

/** The block of a file: its form, which turns into the text of the file in place. */
export function FileSection({ title, description, broken, action, inside = () => false, onSaved, children, ...section }: FileSectionProps) {
  const [open, setOpen] = useState(false)
  const text = broken || open
  return (
    <Section
      {...section}
      title={title}
      description={text ? undefined : description}
      action={
        !broken && (
          <>
            {!text && action}
            <TextToggle of={title} on={open} onClick={() => leave(() => setOpen(!open), open ? (name) => name === section.file : inside)} />
          </>
        )
      }
    >
      {text ? <FileText file={section.file} at="" onSaved={onSaved} onClose={broken ? undefined : () => setOpen(false)} /> : children}
    </Section>
  )
}
