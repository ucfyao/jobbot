import { useCallback, useSyncExternalStore } from 'react'

/** Something being written about an application and not saved yet. */
export type DraftKind = 'cv' | 'letter' | 'note'

interface Draft {
  text: string
  base: string // what was saved when the writing began
}

const keyOf = (id: number, kind: DraftKind) => `jobbot-draft-${id}-${kind}`
const drafts = new Map<string, Draft | null>() // what was read or written, so a snapshot stays the same object
const listeners = new Set<() => void>()

function read(key: string): Draft | null {
  if (!drafts.has(key)) {
    let stored = null
    try {
      stored = JSON.parse(localStorage.getItem(key) ?? 'null')
    } catch {
      // nothing usable stored
    }
    drafts.set(key, stored)
  }
  return drafts.get(key) ?? null
}

function write(key: string, draft: Draft | null) {
  drafts.set(key, draft)
  try {
    if (draft) localStorage.setItem(key, JSON.stringify(draft))
    else localStorage.removeItem(key)
  } catch {
    // storage is full or off: it is still kept until the page closes
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Text that outlives the editor: opening another application, or closing the page, does not lose it.
 * `outdated`: what is saved has changed since the writing began.
 */
export function useDraft(id: number, kind: DraftKind, saved: string) {
  const key = keyOf(id, kind)
  const draft = useSyncExternalStore(subscribe, () => read(key))
  const drop = useCallback(() => write(key, null), [key])
  const change = (text: string) => write(key, text === saved ? null : { text, base: draft?.base ?? saved })
  return { text: draft?.text ?? saved, dirty: draft !== null, outdated: draft !== null && draft.base !== saved, change, drop }
}

export const useHasDraft = (id: number, kind: DraftKind) => useSyncExternalStore(subscribe, () => read(keyOf(id, kind)) !== null)
