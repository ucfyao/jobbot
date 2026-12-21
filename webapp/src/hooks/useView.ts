import { useCallback, useEffect, useRef, useState } from 'react'
import { mayLeave } from '@/lib/unsaved'
import { hashOf, type View, viewAt, viewOf } from '@/lib/view'

const KEY = 'jobbot-view' // the last view, for an address that names none

function initial(): View {
  let stored = null
  try {
    stored = JSON.parse(localStorage.getItem(KEY) ?? 'null')
  } catch {
    // nothing usable stored
  }
  const last = viewOf(stored)
  return viewAt(location.hash, last) ?? last
}

/**
 * The view, kept in the address so Back, Forward and reload work. `go` is false when the user stays to keep
 * unsaved settings; with `replace` it leaves no step for Back to stop at. `onChange` runs on every change of view, from a click or from the browser's buttons.
 */
export function useView(onChange: (next: View, previous: View) => void) {
  const [view, setView] = useState(initial)
  const ref = useRef(view)
  const changed = useRef(onChange)
  changed.current = onChange

  const show = useCallback((next: View) => {
    const previous = ref.current
    ref.current = next
    setView(next)
    changed.current(next, previous)
  }, [])

  const go = useCallback(
    (change: Partial<View>, replace = false): boolean => {
      const next = { ...ref.current, ...change }
      if (hashOf(next) === hashOf(ref.current)) return true
      if (!mayLeave()) return false
      if (replace) history.replaceState(history.state, '', hashOf(next))
      else history.pushState(null, '', hashOf(next))
      show(next)
      return true
    },
    [show],
  )

  useEffect(() => {
    function onPop() {
      const next = viewAt(location.hash, ref.current)
      if (next && hashOf(next) !== hashOf(ref.current)) {
        if (mayLeave()) show(next)
        else history.pushState(null, '', hashOf(ref.current)) // the browser has moved already: put the page back
      }
      if (location.hash !== hashOf(ref.current)) history.replaceState(null, '', hashOf(ref.current))
    }
    onPop() // an address that names no view gets the one shown
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [show])

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(view))
    } catch {
      // ignore storage errors, as in useLocalStorageState
    }
  }, [view])

  return [view, go] as const
}
