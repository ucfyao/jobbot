import {
  BanIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleDotIcon,
  FileTextIcon,
  GaugeIcon,
  type LucideIcon,
  MessageSquareIcon,
  PencilIcon,
  PlayIcon,
  SearchIcon,
  SendIcon,
  StarIcon,
  Trash2Icon,
  TriangleAlertIcon,
} from 'lucide-react'
import { useState } from 'react'
import type { JobDetail, Note } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { type Activity as Item, type ActivityKind, activity, dayTitle } from '@/lib/activity'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'

const ICON: Record<ActivityKind, LucideIcon> = {
  found: SearchIcon,
  scored: GaugeIcon,
  out: BanIcon,
  written: FileTextIcon,
  ready: CheckIcon,
  form: PlayIcon,
  problem: TriangleAlertIcon,
  sent: SendIcon,
  news: MessageSquareIcon,
  good: StarIcon,
  moved: CircleDotIcon,
}

// Colour only for what matters later: news, what went out, and what went wrong.
const TONE: Partial<Record<ActivityKind, string>> = {
  problem: 'bg-red-500/10 text-red-700 dark:text-red-300',
  sent: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  news: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  good: 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-200',
}

const SHORT_DETAIL = 140 // characters: up to here it is shown, not folded

/** What happened to an application, newest first. */
export function ActivityLog({ job }: { job: JobDetail }) {
  const days: { title: string; items: Item[] }[] = []
  for (const item of activity(job)) {
    const title = dayTitle(item.at)
    if (days.at(-1)?.title === title) days.at(-1)?.items.push(item)
    else days.push({ title, items: [item] })
  }
  return (
    <section className="space-y-3">
      {days.map((day) => (
        <div key={day.title} className="space-y-1">
          <h4 className="text-xs font-medium text-muted-foreground">{day.title}</h4>
          <ul>
            {day.items.map((item) => (
              <li key={item.key}>
                <Row item={item} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

interface NotesProps {
  notes: Note[]
  onAdd: (text: string) => Promise<boolean>
  onEdit: (noteId: number, text: string) => Promise<boolean>
  onDelete: (noteId: number) => void
}

/** What the person writes down about an application, newest first. */
export function Notes({ notes, onAdd, onEdit, onDelete }: NotesProps) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">Notes</h3>
      <NewNote onAdd={onAdd} />
      {notes.map((note) => (
        <NoteRow key={note.id} note={note} onEdit={onEdit} onDelete={onDelete} />
      ))}
    </section>
  )
}

function Mark({ kind }: { kind: ActivityKind }) {
  const Icon = ICON[kind]
  return (
    <span className={cn('flex size-6 shrink-0 items-center justify-center rounded-full', TONE[kind] ?? 'bg-muted text-muted-foreground')}>
      <Icon className="size-3.5" aria-hidden />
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

function Row({ item }: { item: Item }) {
  const [open, setOpen] = useState(false)
  const folded = (item.detail?.length ?? 0) > SHORT_DETAIL
  return (
    <div className="flex gap-3 py-1">
      <Mark kind={item.kind} />
      <div className="min-w-0 flex-1 text-sm leading-6">
        <span className={cn(item.kind === 'problem' && 'font-medium')}>{item.text}</span>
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

function NoteRow({ note, onEdit, onDelete }: { note: Note } & Pick<NotesProps, 'onEdit' | 'onDelete'>) {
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

/** One line until there is something in it. */
function NewNote({ onAdd }: { onAdd: NotesProps['onAdd'] }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  async function add() {
    if (!text.trim() || busy) return
    setBusy(true)
    if (await onAdd(text.trim())) setText('')
    setBusy(false)
  }
  return (
    <div className="space-y-2">
      <Textarea
        aria-label="New note"
        rows={1}
        className="min-h-9 resize-none focus:min-h-16"
        placeholder="A call, a question, a salary…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={keys(add)}
      />
      {text.trim() && (
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={add}>
            Add note
          </Button>
          <span className="text-xs text-muted-foreground">
            <Kbd>⌘</Kbd> <Kbd>Enter</Kbd>
          </span>
        </div>
      )}
    </div>
  )
}
