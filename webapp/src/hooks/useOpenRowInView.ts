import { useEffect, useRef } from 'react'

/** For a scrolling list: keeps the open row (aria-current) in view as J/K move through it. */
export function useOpenRowInView(openId: number | null) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [openId])
  return ref
}
