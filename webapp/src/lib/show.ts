/** Goes to a field or a block of the page once it is there, and into it when it takes the focus. */
export function show(id: string, frames = 60) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id)
    if (!target && frames > 0) return show(id, frames - 1) // it may still be loading
    target?.scrollIntoView({ block: target.tagName === 'SECTION' ? 'start' : 'center' })
    target?.focus({ preventScroll: true })
  })
}

/** Goes to the top of a block and into one of its fields, moving on only as far as the field needs to be seen. */
export function showIn(block: string, field: string | undefined, frames = 60) {
  requestAnimationFrame(() => {
    const target = document.getElementById(block)
    if (!target && frames > 0) return showIn(block, field, frames - 1)
    target?.scrollIntoView({ block: 'start' })
    const input = field ? document.getElementById(field) : null
    input?.scrollIntoView({ block: 'nearest' })
    input?.focus({ preventScroll: true })
  })
}
