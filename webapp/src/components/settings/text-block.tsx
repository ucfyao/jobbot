import { useState } from 'react'
import { leave } from '@/lib/unsaved'
import { TextToggle } from './as-text'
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
  const [round, setRound] = useState(0) // a new one reads the file again

  function toggle() {
    if (!editing) return setEditing(true)
    leave(
      () => {
        setEditing(false)
        setRound(round + 1)
      },
      (name) => name === title,
    )
  }
  return (
    <Section title={title} file={file} description={description} action={<TextToggle of={title} on={editing} onClick={toggle} />}>
      <MarkdownFile key={round} id={id} file={file} label={title} editing={editing} onEditing={setEditing} className="max-h-96 overflow-y-auto" {...text} />
    </Section>
  )
}
