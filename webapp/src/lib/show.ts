/** Goes to a field or a block of the page once it is there, and into it when it takes the focus. */
export function show(id: string, frames = 60) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id)
    if (!target && frames > 0) return show(id, frames - 1) // it may still be loading
    target?.scrollIntoView({ block: target.tagName === 'SECTION' ? 'start' : 'center' })
    target?.focus({ preventScroll: true })
  })
}
