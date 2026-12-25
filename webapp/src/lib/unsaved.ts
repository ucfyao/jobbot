import { useEffect, useId } from 'react'
import { confirmed } from '@/lib/confirm'

// What has unsaved edits on the page right now, by the component that holds them.
const unsaved = new Map<string, string>()

const warn = (e: BeforeUnloadEvent) => e.preventDefault()

/** Marks `name` (as the person calls it) as having edits that go away with this component, or with the page. */
export function useUnsaved(name: string, dirty: boolean) {
  const id = useId()
  useEffect(() => {
    if (!dirty) return
    unsaved.set(id, name)
    window.addEventListener('beforeunload', warn) // the same listener counts once, however many are dirty
    return () => {
      unsaved.delete(id)
      if (unsaved.size === 0) window.removeEventListener('beforeunload', warn)
    }
  }, [id, name, dirty])
}

/**
 * Goes on with `then`, at once when nothing would be lost. Otherwise the person is asked first, and nothing
 * happens when they stay. `only`: the names that would be lost; without it, all of them.
 */
export function leave(then: (discarded: boolean) => void, only?: (name: string) => boolean) {
  const names = [...new Set(unsaved.values())].filter(only ?? (() => true))
  if (names.length === 0) return then(false)
  void confirmed({ title: 'Discard your changes?', text: `Not saved yet: ${names.join(', ')}.`, action: 'Discard' }).then((yes) => yes && then(true))
}
