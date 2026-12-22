import { getStates } from '@/api/client'
import type { StatesView, Status } from '@/api/types'

/** The words, lists and rounds of domain/state.py, read once before the page is drawn: the page keeps no
 * copy of them. Until then (or if the server cannot be reached) a status shows as its code name. */
export let STATES: StatesView = { words: {} as Record<Status, string>, lists: { new: [], applying: [], applied: [] }, rounds: {} }

export async function loadStates(): Promise<void> {
  try {
    STATES = await getStates()
  } catch {
    // The page still opens; every other request will say what is wrong.
  }
}
