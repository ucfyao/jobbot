import { useCallback, useSyncExternalStore } from 'react'

/** Whether the window is this wide. As it is: Tailwind's lg, room for the list and the open application next to each other. */
export function useWide(rem = 64): boolean {
  const query = `(min-width: ${rem}rem)`
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query)
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}
