import { ChevronRightIcon, Loader2Icon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, saveConfigValues } from '@/api/client'
import type { FieldProblem, FormFile } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { errorText } from '@/lib/format'
import { useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const copy = <T,>(value: T): T => structuredClone(value)

/** What changed between two versions of a section: single keys by path, or all of it when it is no plain object. */
function changes(key: string, before: unknown, after: unknown): Record<string, unknown> {
  const plain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
  if (!plain(before) || !plain(after)) return { [key]: after }
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((name) => !same(before[name], after[name]))
  // A removed name cannot be sent alone, and a dot in one would read as a path.
  if (names.some((name) => !(name in after) || name.includes('.'))) return { [key]: after }
  return Object.fromEntries(names.map((name) => [`${key}.${name}`, after[name]]))
}

// What the person knows a file as.
const FORM_NAMES: Partial<Record<FormFile, string>> = { 'profile.yaml': 'your details', 'answers.yaml': 'your answers for forms' }

/**
 * A draft of some top-level sections of one config file. Saving sends the changed values together, so what
 * was edited elsewhere since stays; the server writes the file once, keeping its comments, or not at all.
 */
export function useConfigForm<T extends object, K extends keyof T & string>(
  file: FormFile,
  values: T | null,
  keys: K[],
  onSaved: () => void,
  check: (draft: Pick<T, K>) => FieldProblem[] = () => [], // what must be fixed before the draft can be written
) {
  const pick = (v: T | null): Pick<T, K> | null => (v ? (Object.fromEntries(keys.map((k) => [k, copy(v[k])])) as Pick<T, K>) : null)
  const [draft, setDraft] = useState(() => pick(values))
  const [saving, setSaving] = useState(false)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const changed = values && draft ? keys.filter((k) => !same(values[k], draft[k])) : []
  const blocking = draft ? check(draft) : []
  const all = [...blocking, ...problems]
  useUnsaved(FORM_NAMES[file] ?? file, changed.length > 0 || blocking.length > 0)

  // The config is fetched on demand only (on opening and after a save), so new values replace the draft.
  const valuesKey = JSON.stringify(values ? keys.map((k) => values[k]) : null)
  useEffect(() => setDraft(pick(values)), [valuesKey])

  const inside = (loc: string, path: string) => loc === path || loc.startsWith(`${path}.`)

  function set<P extends K>(key: P, value: T[P]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current))
    setProblems((current) => current.filter((p) => !inside(p.loc, key))) // an edited section is checked again on save
  }

  async function save() {
    if (!draft || changed.length === 0 || blocking.length > 0) return
    setSaving(true)
    setProblems([])
    try {
      const result = await saveConfigValues(file, Object.assign({}, ...changed.map((key) => changes(key, values?.[key], draft[key]))))
      toast.success('Saved', { id: 'settings-saved' })
      for (const warning of result.warnings) toast.warning(warning)
      onSaved()
    } catch (error) {
      if (error instanceof ApiError && error.problems.length > 0) {
        setProblems(error.problems)
        toast.error('Not saved: fix the fields marked in red')
      } else toast.error(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  return {
    draft,
    set,
    dirty: changed.length > 0,
    blocked: blocking.length > 0,
    saving,
    save,
    reset: () => {
      setDraft(pick(values))
      setProblems([])
    },
    /** Messages for fields at `path` (e.g. "search.queries") or inside it. */
    problemsAt: (path: string) =>
      all.filter((p) => inside(p.loc, path)).map((p) => ({ message: `${p.message}${p.loc !== path ? ` (${p.loc.slice(path.length + 1)})` : ''}` })),
    /** Whether a field at `path` or inside it has a problem: marks its input in red. */
    invalid: (path: string) => all.some((p) => inside(p.loc, path)),
    problems: all,
  }
}

export type ConfigForm = ReturnType<typeof useConfigForm>

/** A block that shows one line, its title and how it stands, until it is opened. */
export interface Fold {
  open: boolean
  status: string
  onToggle: () => void
}

interface SectionProps {
  id?: string
  title: string
  description?: string
  action?: React.ReactNode
  locked?: boolean // shown, but not to be changed now, as another block of the page is open as text
  fold?: Fold
  children?: React.ReactNode
}

export function Section({ id, title, description, action, locked = false, fold, children }: SectionProps) {
  const closed = fold !== undefined && !fold.open
  const under = closed ? fold.status : description
  return (
    <Card id={id} className={cn('scroll-mt-4 gap-4', locked && 'opacity-50')} inert={locked}>
      <CardHeader>
        <CardTitle>
          <h2>
            {fold ? (
              <button type="button" aria-expanded={fold.open} onClick={fold.onToggle} className="-ml-1 flex cursor-pointer items-center gap-1 rounded-md pr-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11">
                <ChevronRightIcon className={cn('size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', fold.open && 'rotate-90')} />
                {title}
              </button>
            ) : (
              title
            )}
          </h2>
        </CardTitle>
        {under && <CardDescription className={cn(fold && 'pl-4')}>{under}</CardDescription>}
        {action && <CardAction>{action}</CardAction>}
      </CardHeader>
      {children && !closed && <CardContent className="space-y-5">{children}</CardContent>}
    </Card>
  )
}

export function Problems({ errors }: { errors: { message: string }[] }) {
  return errors.length > 0 ? <FieldError errors={errors} /> : null
}

/** One line of text that may be long: it wraps and grows, so all of it shows, but takes no line breaks. */
export function LongInput({ onChange, ...props }: Omit<React.ComponentProps<'textarea'>, 'onChange'> & { onChange: (v: string) => void }) {
  return (
    <Textarea
      rows={1}
      {...props}
      className="min-h-8 resize-none py-1 leading-5.5"
      onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.preventDefault()}
      onChange={(e) => onChange(e.target.value.replace(/\s*\n\s*/g, ' '))}
    />
  )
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
    const items = text
      .split(',')
      .map((t) => t.trim())
      .filter((t) => t && !value.includes(t))
    if (items.length) onChange([...value, ...items])
    setText('')
  }
  return (
    <div
      aria-invalid={invalid || undefined}
      className="flex min-h-8 w-full flex-wrap items-center gap-1.5 rounded-lg pointer-coarse:min-h-11 pointer-coarse:gap-2 border border-input bg-transparent px-1.5 py-1 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30"
    >
      {value.map((item) => (
        <Badge key={item} variant="secondary" className="gap-1 pr-1 font-normal pointer-coarse:h-9 pointer-coarse:gap-2 pointer-coarse:pr-3">
          {item}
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
        className="h-6 min-w-32 flex-1 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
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

export function NumberInput({
  value,
  onChange,
  min,
  max,
  id,
  className,
  invalid,
  'aria-label': label,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  id?: string
  className?: string
  invalid?: boolean
  'aria-label'?: string
}) {
  return (
    <Input
      id={id}
      aria-label={label}
      aria-invalid={invalid || undefined}
      type="number"
      inputMode="numeric"
      className={className ?? 'max-w-32'}
      value={Number.isNaN(value) ? '' : value}
      min={min}
      max={max}
      onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
    />
  )
}

type Savable = Pick<ConfigForm, 'dirty' | 'blocked' | 'saving' | 'save' | 'reset' | 'problems'> & { file: string }

/** Sticks to the bottom of the page while one of the page's forms has something to save. */
export function SaveBar({ forms }: { forms: Savable[] }) {
  const dirty = forms.filter((f) => f.dirty)
  const problems = forms.reduce((n, f) => n + f.problems.length, 0)
  const saving = forms.some((f) => f.saving)
  if (dirty.length === 0 && problems === 0) return null
  return (
    <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-lg border bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
      <span className="text-sm">
        {problems > 0 ? (
          <span className="text-destructive">
            {problems} field{problems === 1 ? '' : 's'} to fix
          </span>
        ) : (
          'Unsaved changes'
        )}
      </span>
      <div className="ml-auto flex gap-2">
        <Button variant="ghost" size="sm" onClick={() => forms.forEach((f) => f.reset())} disabled={saving}>
          Discard
        </Button>
        <Button
          size="sm"
          onClick={async () => {
            for (const f of dirty) await f.save()
          }}
          disabled={saving || dirty.length === 0 || forms.some((f) => f.blocked)}
        >
          {saving && <Loader2Icon className="animate-spin" />} Save
        </Button>
      </div>
    </div>
  )
}

/** Rows of short text fields, one per column, with Add and Remove. */
export function Rows<T extends Record<string, string>>({
  rows,
  columns,
  blank,
  onChange,
  invalid,
}: {
  rows: T[]
  columns: [keyof T & string, string][]
  blank: T
  onChange: (rows: T[]) => void
  invalid: (row: number, key: string) => boolean
}) {
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex gap-2">
          <div className="grid flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
            {columns.map(([key, label]) => (
              <Input
                key={key}
                aria-label={label}
                aria-invalid={invalid(i, key) || undefined}
                placeholder={label}
                value={row[key]}
                onChange={(ev) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: ev.target.value } : r)))}
              />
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
