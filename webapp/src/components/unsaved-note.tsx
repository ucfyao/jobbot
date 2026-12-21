import type { useDraft } from '@/lib/drafts'

interface Props {
  draft: ReturnType<typeof useDraft>
  what: string
  otherwise: string // said while nothing is changed
  first?: string // more important than that it is kept
}

/** Beside Save: that the writing is safe, or that saving would replace something newer. */
export function UnsavedNote({ draft, what, otherwise, first }: Props) {
  const text = draft.outdated ? `The saved ${what} changed since you began: saving replaces it.` : (first ?? (draft.dirty ? 'Not saved yet. Your changes are kept if you leave.' : otherwise))
  return <p className="mr-auto text-xs text-muted-foreground">{text}</p>
}
