/** Goes to a field or a block of the page once it is there, and into it when it takes the focus. */
export function show(id: string) {
  requestAnimationFrame(() => {
    const target = document.getElementById(id)
    target?.scrollIntoView({ block: target.tagName === 'SECTION' ? 'start' : 'center' })
    target?.focus({ preventScroll: true })
  })
}
