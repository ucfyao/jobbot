import { useSyncExternalStore } from 'react'

const query = window.matchMedia('(min-width: 64rem)') // Tailwind's lg, where the list and the application sit side by side

function subscribe(onChange: () => void) {
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

/** Whether there is room for the list and the open application next to each other. */
export function useWide(): boolean {
  return useSyncExternalStore(subscribe, () => query.matches)
}
