import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Section } from './form-kit'
import { useTextFile } from './use-text-file'

interface Props {
  id: string // of the text box
  title: string
  file: string
  description: string
  placeholder: string
  example?: string // offered while the box is empty; nothing is saved until the person saves it
  notes?: boolean // a file that holds only its template's notes shows as empty
  onSaved: () => void
}

/** A file that is plain text. It is long and half-written for a while, so it is saved with a button. */
export function TextBlock({ id, title, file, description, placeholder, example, notes, onSaved }: Props) {
  const text = useTextFile(file, title, onSaved, { notes })
  return (
    <Section title={title} file={file} description={description}>
      <Textarea
        id={id}
        aria-label={title}
        className="max-h-60 min-h-20 pointer-coarse:max-h-80"
        placeholder={placeholder}
        disabled={!text.loaded}
        value={text.text}
        onChange={(e) => text.setText(e.target.value)}
      />
      {example && text.loaded && !text.text.trim() && (
        <Button variant="outline" size="sm" className="mt-2" onClick={() => text.setText(example)}>
          Use an example
        </Button>
      )}
      {text.dirty && (
        <div className="mt-2 flex justify-end gap-2">
          <Button size="sm" variant="ghost" disabled={text.saving} onClick={text.reset}>
            Cancel
          </Button>
          <Button size="sm" disabled={text.saving} onClick={() => void text.save()}>
            Save
          </Button>
        </div>
      )}
    </Section>
  )
}
