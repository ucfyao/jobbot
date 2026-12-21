/** A link to a view: a plain click goes there within the page, any other click is the browser's (a new tab). */
export function PageLink({ onGo, ...props }: Omit<React.ComponentProps<'a'>, 'onClick'> & { onGo: () => void }) {
  return (
    <a
      {...props}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        onGo()
      }}
    />
  )
}
