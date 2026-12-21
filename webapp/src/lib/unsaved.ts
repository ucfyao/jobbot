import { useEffect, useId } from 'react'

// What has unsaved edits on the page right now, by the component that holds them.
const unsaved = new Map<string, string>()

const warn = (e: BeforeUnloadEvent) => e.preventDefault()

/** Marks `name` (a config file) as having edits that go away with this component, or with the page. */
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

/** Asks before leaving a page with unsaved edits; true when there are none or they may go. */
export function mayLeave(): boolean {
  if (unsaved.size === 0) return true
  return window.confirm(`Discard your changes to ${[...unsaved.values()].join(' and ')}?`)
}
