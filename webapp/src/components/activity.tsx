import { ChevronDownIcon, ChevronRightIcon, type LucideIcon, MessageSquareIcon, PencilIcon, PlusIcon, SendIcon, StarIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import { useState } from 'react'
import type { JobDetail, Note } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useDraft } from '@/lib/drafts'
import { type Activity as Item, type ActivityKind, activity, dayTitle } from '@/lib/activity'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'

// What matters later has a coloured mark: what went out, what came back, what went wrong. The rest are dots on the line.
const MARK: Partial<Record<ActivityKind, { icon: LucideIcon; tone: string }>> = {
  problem: { icon: TriangleAlertIcon, tone: 'bg-red-500/10 text-red-700 dark:text-red-300' },
  sent: { icon: SendIcon, tone: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300' },
  news: { icon: MessageSquareIcon, tone: 'bg-sky-500/15 text-sky-800 dark:text-sky-300' },
  good: { icon: StarIcon, tone: 'bg-emerald-600 text-white dark:bg-emerald-500 dark:text-emerald-950' },
}

const SHORT_DETAIL = 140 // characters: up to here it is shown, not folded

interface NoteActions {
  onAdd: (text: string) => Promise<boolean>
  onEdit: (noteId: number, text: string) => Promise<boolean>
  onDelete: (noteId: number) => void
}

/** What happened to an application, newest first, along one line. Closed, it says the last thing. What the person
 * wrote down about it belongs to that, and always shows. */
export function History({ job, onAdd, onEdit, onDelete }: { job: JobDetail } & NoteActions) {
  const [open, setOpen] = useState(false)
  const [writing, setWriting] = useState(false)
  const draft = useDraft(job.application_id, 'note', '')
  const items = activity(job)
  const box = writing || draft.text !== '' // one left half-written is still there
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          disabled={items.length === 0}
          onClick={() => setOpen(!open)}
          className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-sm text-left text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11"
        >
          <span className="font-semibold">History</span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{!open && items.length > 0 && `${items[0].text} · ${dayTitle(items[0].at)}`}</span>
          <ChevronDownIcon className={cn('size-4 shrink-0 text-muted-foreground transition-transform group-hover:text-foreground motion-reduce:transition-none', open && 'rotate-180')} />
        </button>
        {!box && (
          <Button variant="ghost" size="sm" className="-mr-2 shrink-0 text-muted-foreground pointer-coarse:h-11" onClick={() => setWriting(true)}>
            <PlusIcon /> Add a note
          </Button>
        )}
      </div>
      {box && <NewNote draft={draft} focus={writing} onAdd={onAdd} onClose={() => setWriting(false)} />}
      {job.notes.map((note) => (
        <NoteRow key={note.id} note={note} onEdit={onEdit} onDelete={onDelete} />
      ))}
      {open && (
        <ol>
          {items.map((item, i) => {
            const day = dayTitle(item.at)
            const first = i === 0
            const last = i === items.length - 1
            return (
              <li key={item.key} className="relative">
                {/* The line runs from the first mark to the last one. */}
                {!first && <span aria-hidden className="absolute top-0 left-3 h-full w-px -translate-x-1/2 bg-border" />}
                {(first || day !== dayTitle(items[i - 1].at)) && <h4 className={cn('pb-1 pl-9 text-xs font-medium text-muted-foreground', !first && 'pt-2')}>{day}</h4>}
                <div className="relative">
                  {first && !last && <span aria-hidden className="absolute top-3 bottom-0 left-3 w-px -translate-x-1/2 bg-border" />}
                  {last && !first && <span aria-hidden className="absolute top-3 bottom-0 left-0 w-6 bg-background" />}
                  <Row item={item} latest={first} />
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}

function Mark({ kind, latest }: { kind: ActivityKind; latest: boolean }) {
  const mark = MARK[kind]
  return (
    <span aria-hidden className="relative flex size-6 shrink-0 items-center justify-center">
      {mark ? (
        <span className="rounded-full bg-background">
          <span className={cn('flex size-6 items-center justify-center rounded-full', mark.tone)}>
            <mark.icon className="size-3.5" />
          </span>
        </span>
      ) : (
        <span className={cn('size-2.5 rounded-full border-2 bg-background ring-4 ring-background', latest ? 'border-foreground bg-foreground' : 'border-muted-foreground/60')} />
      )}
    </span>
  )
}

function Time({ at }: { at: string }) {
  return (
    <time dateTime={at} title={new Date(at).toLocaleString()} className="ml-auto shrink-0 pl-3 text-xs leading-6 text-muted-foreground tabular-nums">
      {new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
    </time>
  )
}

function Row({ item, latest }: { item: Item; latest: boolean }) {
  const [open, setOpen] = useState(false)
  const folded = (item.detail?.length ?? 0) > SHORT_DETAIL
  return (
    <div className="flex gap-3 pb-3">
      <Mark kind={item.kind} latest={latest} />
      <div className="min-w-0 flex-1 text-sm leading-6">
        <span className={cn((latest || MARK[item.kind]) && 'font-medium')}>{item.text}</span>
        {folded && (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`Details: ${item.text}`}
            onClick={() => setOpen(!open)}
            className="ml-2 inline-flex cursor-pointer items-center gap-0.5 align-middle text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronRightIcon className={cn('size-3.5 transition-transform', open && 'rotate-90')} /> Details
          </button>
        )}
        {item.detail && (!folded || open) && <p className="text-xs leading-relaxed wrap-anywhere whitespace-pre-line text-muted-foreground">{item.detail}</p>}
      </div>
      <Time at={item.at} />
    </div>
  )
}

/** ⌘ Enter saves, Escape leaves. */
function keys(save: () => void, leave?: () => void) {
  return (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) save()
    else if (e.key === 'Escape') leave?.()
  }
}

function NoteRow({ note, onEdit, onDelete }: { note: Note } & Pick<NoteActions, 'onEdit' | 'onDelete'>) {
  const [draft, setDraft] = useState<string | null>(null) // null: not being edited
  const [busy, setBusy] = useState(false)
  async function save() {
    const text = draft?.trim()
    if (!text || busy) return
    setBusy(true)
    if (text === note.text || (await onEdit(note.id, text))) setDraft(null)
    setBusy(false)
  }
  return (
    <div className="rounded-lg bg-amber-500/5 px-3 py-2 text-sm ring-1 ring-amber-500/20">
      {draft === null ? (
        <>
          <p className="wrap-anywhere whitespace-pre-wrap">{note.text}</p>
          <div className="mt-1 flex items-center">
            <span className="mr-auto text-xs text-muted-foreground">{formatTime(note.created_at)}</span>
            <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Edit note" onClick={() => setDraft(note.text)}>
              <PencilIcon />
            </Button>
            <Button variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Delete note" onClick={() => onDelete(note.id)}>
              <Trash2Icon />
            </Button>
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <Textarea autoFocus aria-label="Note" className="bg-background" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={keys(save, () => setDraft(null))} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button size="sm" variant="outline" disabled={busy || !draft.trim()} onClick={save}>
              Save
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

function NewNote({ draft, focus, onAdd, onClose }: { draft: ReturnType<typeof useDraft>; focus: boolean; onAdd: NoteActions['onAdd']; onClose: () => void }) {
  const { text, change, drop } = draft
  const [busy, setBusy] = useState(false)
  function close() {
    drop()
    onClose()
  }
  async function add() {
    if (!text.trim() || busy) return
    setBusy(true)
    if (await onAdd(text.trim())) close()
    setBusy(false)
  }
  return (
    <div className="space-y-2">
      <Textarea
        autoFocus={focus}
        aria-label="New note"
        className="min-h-16 resize-none"
        placeholder="Only you see this. For example: HR calls on Wednesday"
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={keys(add, () => !text.trim() && close())}
      />
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={close}>
          Cancel
        </Button>
        <Button size="sm" variant="outline" disabled={busy || !text.trim()} onClick={add}>
          Save note
        </Button>
      </div>
    </div>
  )
}
