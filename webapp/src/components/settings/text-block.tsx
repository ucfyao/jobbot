import { PencilIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Section } from './form-kit'
import { MarkdownFile } from './markdown-file'

interface Props {
  id: string // of what starts editing
  title: string
  file: string
  description: string
  placeholder: string
  example?: string
  notes?: boolean
  onSaved: () => void
}

/** The block of a file that is plain writing. */
export function TextBlock({ id, title, file, description, ...text }: Props) {
  const [editing, setEditing] = useState(false)
  return (
    <Section
      title={title}
      file={file}
      description={description}
      action={
        !editing && (
          <Button variant="ghost" size="icon-sm" className="text-muted-foreground pointer-coarse:size-11" aria-label={`Edit ${title}`} title="Edit" onClick={() => setEditing(true)}>
            <PencilIcon />
          </Button>
        )
      }
    >
      <MarkdownFile id={id} file={file} label={title} editing={editing} onEditing={setEditing} className="max-h-96 overflow-y-auto" {...text} />
    </Section>
  )
}
