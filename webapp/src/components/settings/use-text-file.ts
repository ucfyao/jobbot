import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { getConfigFile, saveConfigFile } from '@/api/client'
import { savedToast } from '@/hooks/useConfig'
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

  const read = useCallback(async () => {
    try {
      const { text: found } = await getConfigFile(file)
      const shown = notes && !saysSomething(found) ? '' : found
      setSaved(shown)
      setText(shown)
    } catch (error) {
      toast.error(errorText(error))
    }
  }, [file, notes])

  useEffect(() => {
    void read()
  }, [read])

  async function save(): Promise<boolean> {
    setSaving(true)
    try {
      const result = await saveConfigFile(file, text)
      setSaved(text)
      savedToast(file, () => {
        void read()
        onSaved()
      })
      for (const warning of result.warnings) toast.warning(warning)
      onSaved()
      return true
    } catch (error) {
      toast.error(errorText(error))
      return false
    } finally {
      setSaving(false)
    }
  }

  return { loaded: saved !== null, text, setText, dirty, saving, save, reset: () => setText(saved ?? '') }
}
