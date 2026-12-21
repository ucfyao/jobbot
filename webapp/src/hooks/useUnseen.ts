import { useEffect } from 'react'
import { useLocalStorageState } from '@/hooks/useLocalStorageState'
import type { LiveRow } from '@/lib/live'

interface Seen {
  run: number | null
  at: Record<string, string> // application id -> the time of the change the person has seen
}

/** The applications the run changed that have not been opened since. Opening one, or having it open, marks it seen. */
export function useUnseen(run: number | null, rows: Map<number, LiveRow>, openId: number | null): Set<number> {
  const [stored, setStored] = useLocalStorageState<Seen>('jobbot-seen', { run: null, at: {} })
  const seen = stored?.run === run ? stored.at : {} // each run starts over
  const openRow = openId === null ? undefined : rows.get(openId)
  const openAt = openRow && !openRow.busy ? openRow.event.at : null

  useEffect(() => {
    if (openId !== null && openAt !== null)
      setStored((prev) => ({ run, at: { ...(prev?.run === run ? prev.at : {}), [openId]: openAt } }))
  }, [run, openId, openAt]) // eslint-disable-line react-hooks/exhaustive-deps

  return new Set([...rows].filter(([id, row]) => !row.busy && id !== openId && seen[id] !== row.event.at).map(([id]) => id))
}
