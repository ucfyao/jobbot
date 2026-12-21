/** The small heading of a part of the open application, with its buttons on the same line. */
export function SectionTitle({ title, children }: { title?: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-2">
      {title && <h3 className="mr-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</h3>}
      {children}
    </div>
  )
}
