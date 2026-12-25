import { useCallback, useEffect, useRef, useState } from 'react'
import { leave } from '@/lib/unsaved'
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
 * The view, kept in the address so Back, Forward and reload work. `go` asks first when unsaved edits would be
 * lost, and runs `then` once it is there; with `replace` it leaves no step for Back to stop at. `onChange` runs on every change of view, from a click or from the browser's buttons.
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
    (change: Partial<View>, replace = false, then?: () => void) => {
      if (hashOf({ ...ref.current, ...change }) === hashOf(ref.current)) return then?.()
      leave(() => {
        const next = { ...ref.current, ...change }
        if (replace) history.replaceState(history.state, '', hashOf(next))
        else history.pushState(null, '', hashOf(next))
        show(next)
        then?.()
      })
    },
    [show],
  )

  useEffect(() => {
    function onPop() {
      const next = viewAt(location.hash, ref.current)
      if (next && hashOf(next) !== hashOf(ref.current)) {
        const here = hashOf(ref.current)
        let left = false
        leave((asked) => {
          left = true
          if (asked) history.pushState(null, '', hashOf(next))
          show(next)
        })
        if (!left) history.pushState(null, '', here) // the browser has moved already: put the address back while asking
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
