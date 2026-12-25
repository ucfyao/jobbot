import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { getConfigFile, saveConfigFile } from '@/api/client'
import type { FieldProblem } from '@/api/types'
import { errorText } from '@/lib/format'
import { saysSomething } from '@/lib/markdown'
import { useUnsaved } from '@/lib/unsaved'

/** A Markdown file edited as one text box. With `notes`, a file that holds only its template's notes shows as empty. */
export function useTextFile(file: string, label: string, onSaved: () => void, { notes = false } = {}) {
  const [saved, setSaved] = useState<string | null>(null) // null until it is read
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const dirty = saved !== null && text !== saved
  useUnsaved(label, dirty)

  useEffect(() => {
    let live = true
    getConfigFile(file)
      .then((read) => {
        if (!live) return
        const shown = notes && !saysSomething(read.text) ? '' : read.text
        setSaved(shown)
        setText(shown)
      })
      .catch((error) => toast.error(errorText(error)))
    return () => {
      live = false
    }
  }, [file, notes])

  async function save() {
    setSaving(true)
    try {
      await saveConfigFile(file, text)
      setSaved(text)
      toast.success('Saved', { id: 'settings-saved' })
      onSaved()
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  return { file, loaded: saved !== null, text, setText, dirty, blocked: false, saving, save, reset: () => setText(saved ?? ''), problems: [] as FieldProblem[] }
}
