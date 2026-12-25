import { CircleHelpIcon, Loader2Icon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'

/** Finger-sized controls on a touch screen; a mouse keeps the compact ones. */
export const TOUCH =
  'pointer-coarse:[&_[data-slot=button]]:min-h-11 pointer-coarse:[&_[data-slot=button]]:min-w-11 pointer-coarse:[&_[data-slot=input]]:h-11 pointer-coarse:[&_[data-slot=select-trigger]]:h-11 pointer-coarse:[&_[data-slot=textarea]]:min-h-11 pointer-coarse:[&_[data-slot=textarea]]:py-2.5 pointer-coarse:[&_[data-slot=checkbox]]:after:-inset-y-3.5 pointer-coarse:[&_[data-slot=switch]]:after:-inset-y-3.5 pointer-coarse:[&_[data-slot=dialog-close]]:size-11'

/** The `?` beside a name: what the setting is for, on hover, focus or a tap. */
export function Help({ of, text }: { of: string; text: string | undefined }) {
  const [open, setOpen] = useState(false)
  if (!text) return null
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`About ${of}`}
          className="relative inline-flex shrink-0 cursor-help rounded-full text-muted-foreground/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5"
          onClick={(e) => {
            e.preventDefault() // a tap opens it: by itself, a click closes a tooltip
            setOpen(true)
          }}
        >
          <CircleHelpIcon className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="block max-w-72 leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  )
}

interface RowProps {
  title: string
  help?: string
  hint?: React.ReactNode // about the value as it is now; what the setting is for goes in `help`
  htmlFor?: string
  required?: boolean // and still empty
  changed?: boolean // and not saved yet
  wide?: boolean // the control under the name, not beside it
  className?: string
  errors?: { message: string }[]
  children: React.ReactNode
}

/** One setting: its name on the left, what it is now on the right, to be changed there. */
export function Row({ title, help, hint, htmlFor, required, changed, wide, className, errors = [], children }: RowProps) {
  return (
    <div className={cn('py-1', !wide && 'grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-[9.5rem_minmax(0,1fr)] items-center gap-x-3', className)}>
      <div className={cn('flex min-w-0 items-center gap-1.5 text-sm', wide && 'mb-1.5')}>
        <label htmlFor={htmlFor} className="min-w-0 text-muted-foreground">
          {title}
        </label>
        <Help of={title} text={help} />
        {required && <span className="size-1.5 shrink-0 rounded-full bg-amber-500" role="img" aria-label="Still needed" />}
        {changed && <span className="size-1.5 shrink-0 rounded-full bg-sky-500" role="img" aria-label="Changed, not saved" title="Changed, not saved" />}
      </div>
      <div className="min-w-0">{children}</div>
      {(hint || errors.length > 0) && (
        <div className={cn('text-xs text-muted-foreground', wide ? 'mt-1' : 'col-start-2 px-2.5 pt-0.5')}>
          {hint}
          <Problems errors={errors} />
        </div>
      )}
    </div>
  )
}

// Reads as text until it is pointed at or typed in.
export const QUIET = 'border-transparent hover:border-input pointer-coarse:border-input/60 dark:bg-transparent dark:hover:bg-input/30'

interface FieldProps {
  id: string
  label: string
  value: string
  placeholder?: string
  type?: 'text' | 'email' | 'tel' | 'url' | 'password'
  autoComplete?: string
  list?: string
  invalid?: boolean
  required?: boolean // and still empty: it says so, and looks like a box to fill in
  quiet?: boolean
  long?: boolean // it wraps and grows, so all of it shows, but takes no line breaks
  onChange: (value: string) => void
  onEnter: () => void
  onEscape?: () => void // left out when there is nothing to take back
  onBlur?: () => void
}

/** A line of text; what is done with it is up to the form it is in. */
export function Field({ label, invalid, required, quiet = true, long, type = 'text', onChange, onEnter, onEscape, ...input }: FieldProps) {
  const shared = {
    ...input,
    'aria-label': label,
    'aria-invalid': invalid || undefined,
    'aria-required': required || undefined,
    'data-escape': 'own',
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
        e.preventDefault()
        onEnter()
      } else if (e.key === 'Escape' && onEscape) {
        e.stopPropagation()
        onEscape()
      }
    },
  }
  const look = cn(quiet && !required && QUIET, 'text-ellipsis', required && 'pr-20')
  return (
    <Needed on={required}>
      {long ? <Textarea {...shared} rows={1} className={cn(look, 'min-h-8 resize-none py-1 leading-5.5')} /> : <Input {...shared} type={type} className={look} />}
    </Needed>
  )
}

/** Says "Required" inside a control that is still empty. */
export function Needed({ on = false, className, children }: { on?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <div className="relative">
      {children}
      {on && (
        <span aria-hidden className={cn('pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs font-medium text-amber-700 dark:text-amber-400', className)}>
          Required
        </span>
      )}
    </div>
  )
}

/** What a field holds once it is saved: one line, without the spaces around it. */
export const oneLine = (typed: string) => typed.trim().replace(/\s*\n\s*/g, ' ')

interface TextFieldProps extends Omit<FieldProps, 'onChange' | 'onEnter' | 'onEscape' | 'onBlur'> {
  onSave: (value: string) => Promise<boolean>
}

/** A text of a run, saved when it is left, or with Enter; Esc takes it back. One the server refuses stays, to be put right. */
export function TextField({ value, onSave, ...field }: TextFieldProps) {
  const [typed, setTyped] = useState<string | null>(null) // null: not being changed
  const [saving, setSaving] = useState(false)
  useUnsaved(field.label, typed !== null && typed.trim() !== value && !saving)

  async function leave() {
    if (typed === null || saving) return
    const next = oneLine(typed)
    if (next === value) return setTyped(null)
    setSaving(true)
    if (await onSave(next)) setTyped(null)
    setSaving(false)
  }
  return <Field {...field} value={typed ?? value} onChange={setTyped} onEnter={() => void leave()} onEscape={typed !== null ? () => setTyped(null) : undefined} onBlur={() => void leave()} />
}

/** Under a form with changes: nothing is saved before Save. It stays in sight while its block is. */
export function SaveBar({ changes, saving, onSave, onCancel }: { changes: number; saving: boolean; onSave: () => void; onCancel: () => void }) {
  if (changes === 0) return null
  return (
    // Below the bottom edge by the page's own padding, which a sticky box would otherwise stay clear of.
    <div className="sticky -bottom-4 z-10 lg:-bottom-6 -mx-3 mt-3 -mb-3 flex items-center gap-2 rounded-b-xl border-t bg-card px-3 py-2.5 sm:-mx-4 sm:px-4">
      <p role="status" className="mr-auto text-sm text-muted-foreground">
        {changes === 1 ? '1 change' : `${changes} changes`} not saved
      </p>
      <Button size="sm" variant="ghost" disabled={saving} onClick={onCancel}>
        Cancel
      </Button>
      <Button size="sm" disabled={saving} onClick={onSave}>
        {saving && <Loader2Icon className="animate-spin motion-reduce:animate-none" />} Save
      </Button>
    </div>
  )
}

interface SectionProps {
  id?: string
  title: string
  file?: string // where it is kept
  description?: string
  action?: React.ReactNode
  children?: React.ReactNode
}

/** A block of the page, as a card with its name on top: one config file, or one service. */
export function Section({ id, title, file, description, action, children }: SectionProps) {
  return (
    <section id={id} aria-label={title} className="scroll-mt-4 rounded-xl border bg-card">
      <div className="rounded-t-[inherit] bg-muted/60 px-3 py-2.5 last:rounded-b-[inherit] not-last:border-b sm:px-4">
        <div className="flex min-h-8 items-center gap-2">
          <h2 className="text-base font-semibold">{title}</h2>
          {file && <span className="min-w-0 truncate font-mono text-xs text-muted-foreground max-sm:hidden">{file}</span>}
          {action && <div className="ml-auto flex items-center gap-1">{action}</div>}
        </div>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="px-3 py-3 sm:px-4">{children}</div>}
    </section>
  )
}

/** The name of a part of a block. */
export const Group = ({ title }: { title: string }) => <h3 className="mt-4 mb-1 text-sm font-medium sm:col-span-2">{title}</h3>

export function Problems({ errors }: { errors: { message: string }[] }) {
  return errors.length > 0 ? <FieldError errors={errors} /> : null
}

/** A list of short strings as chips in one box: Enter, comma or leaving the box adds; × or Backspace removes. */
export function TagInput({
  value,
  onChange,
  placeholder,
  id,
  invalid,
  'aria-label': label,
}: {
  value: string[]
  onChange: (v: string[]) => void
  placeholder?: string
  id?: string
  invalid?: boolean
  'aria-label'?: string
}) {
  const [text, setText] = useState('')
  const add = () => {
    const items = [...new Set(text.split(',').map((t) => t.trim()))].filter((t) => t && !value.includes(t))
    if (items.length) onChange([...value, ...items])
    setText('')
  }
  return (
    <div
      aria-invalid={invalid || undefined}
      className="flex min-h-8 w-full flex-wrap items-center gap-1.5 rounded-lg pointer-coarse:min-h-11 pointer-coarse:gap-2 border border-input bg-transparent px-1.5 py-1 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30"
    >
      {value.map((item) => (
        <Badge key={item} variant="secondary" className="max-w-full gap-1 pr-1 font-normal pointer-coarse:h-9 pointer-coarse:gap-2 pointer-coarse:pr-3">
          <span className="truncate">{item}</span>
          <button
            type="button"
            className="relative cursor-pointer rounded-sm p-0.5 hover:bg-foreground/10 pointer-coarse:after:absolute pointer-coarse:after:-inset-3.5"
            aria-label={`Remove ${item}`}
            onClick={() => onChange(value.filter((v) => v !== item))}
          >
            <XIcon className="size-3" />
          </button>
        </Badge>
      ))}
      <input
        id={id}
        aria-label={label}
        value={text}
        placeholder={value.length ? 'Add more' : (placeholder ?? 'Type and press Enter')}
        className="h-6 min-w-24 flex-1 pointer-coarse:h-9 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground md:text-sm"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add()
          } else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1))
        }}
        onBlur={add}
      />
    </div>
  )
}

/** Rows of short text fields, one per column, with Add and Remove. */
export function Rows<T extends Record<string, string>>({ rows, columns, blank, onChange }: { rows: T[]; columns: [keyof T & string, string][]; blank: T; onChange: (rows: T[]) => void }) {
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex gap-2">
          <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-(--columns)" style={{ '--columns': `repeat(${columns.length}, minmax(0, 1fr))` } as React.CSSProperties}>
            {columns.map(([key, label]) => (
              <Input key={key} aria-label={label} placeholder={label} value={row[key]} onChange={(ev) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: ev.target.value } : r)))} />
            ))}
          </div>
          <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => onChange([...rows, { ...blank }])}>
        <PlusIcon /> Add
      </Button>
    </div>
  )
}
