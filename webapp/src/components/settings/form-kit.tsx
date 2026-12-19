import { Loader2Icon, PlusIcon, XIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, saveConfigSection } from '@/api/client'
import type { FieldProblem, FormFile } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { errorText } from '@/lib/format'

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const copy = <T,>(value: T): T => structuredClone(value)

/**
 * A draft of some top-level sections of one config file. Saving sends each changed section to the
 * server, which validates the whole file and writes it keeping its comments.
 */
export function useConfigForm<T extends object, K extends keyof T & string>(
  file: FormFile,
  values: T | null,
  keys: K[],
  onSaved: () => void,
  toFile: (key: string, value: unknown) => unknown = (_key, value) => value, // the shape written to the file
) {
  const pick = (v: T | null): Pick<T, K> | null => (v ? (Object.fromEntries(keys.map((k) => [k, copy(v[k])])) as Pick<T, K>) : null)
  const [draft, setDraft] = useState(() => pick(values))
  const [saving, setSaving] = useState(false)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const changed = values && draft ? keys.filter((k) => !same(values[k], draft[k])) : []

  // The config is fetched on demand only (on opening and after a save), so new values replace the draft.
  const valuesKey = JSON.stringify(values ? keys.map((k) => values[k]) : null)
  useEffect(() => setDraft(pick(values)), [valuesKey])

  function set<P extends K>(key: P, value: T[P]) {
    setDraft((current) => (current ? { ...current, [key]: value } : current))
  }

  async function save() {
    if (!draft) return
    setSaving(true)
    setProblems([])
    try {
      const warnings: string[] = []
      for (const key of changed) {
        const result = await saveConfigSection(file, key, toFile(key, draft[key]))
        warnings.push(...result.warnings)
      }
      toast.success(`Saved ${file}`)
      for (const warning of warnings) toast.warning(warning)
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
    saving,
    save,
    reset: () => {
      setDraft(pick(values))
      setProblems([])
    },
    /** Messages for fields at `path` (e.g. "search.queries") or inside it. */
    problemsAt: (path: string) =>
      problems.filter((p) => p.loc === path || p.loc.startsWith(`${path}.`)).map((p) => ({ message: `${p.message}${p.loc !== path ? ` (${p.loc.slice(path.length + 1)})` : ''}` })),
    problems,
  }
}

export type ConfigForm = ReturnType<typeof useConfigForm>

export function Section({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-5">{children}</CardContent>
    </Card>
  )
}

export function Problems({ errors }: { errors: { message: string }[] }) {
  return errors.length > 0 ? <FieldError errors={errors} /> : null
}

/** A list of short strings as chips: Enter or comma adds, × removes. */
export function TagInput({ value, onChange, placeholder, id }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; id?: string }) {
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
    <div className="space-y-2">
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((item) => (
            <Badge key={item} variant="secondary" className="gap-1 pr-1 font-normal">
              {item}
              <button
                type="button"
                className="cursor-pointer rounded-sm p-0.5 hover:bg-foreground/10"
                aria-label={`Remove ${item}`}
                onClick={() => onChange(value.filter((v) => v !== item))}
              >
                <XIcon className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Input
          id={id}
          value={text}
          placeholder={placeholder ?? 'Type and press Enter'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') {
              e.preventDefault()
              add()
            }
          }}
          onBlur={add}
        />
        <Button type="button" variant="outline" size="icon" aria-label="Add" onClick={add} disabled={!text.trim()}>
          <PlusIcon />
        </Button>
      </div>
    </div>
  )
}

export function NumberInput({ value, onChange, min, max, id, className }: { value: number; onChange: (v: number) => void; min?: number; max?: number; id?: string; className?: string }) {
  return (
    <Input
      id={id}
      type="number"
      inputMode="numeric"
      className={className ?? 'w-28'}
      value={Number.isNaN(value) ? '' : value}
      min={min}
      max={max}
      onChange={(e) => onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
    />
  )
}

type Savable = Pick<ConfigForm, 'dirty' | 'saving' | 'save' | 'reset' | 'problems'> & { file: string }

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
          <>
            Unsaved changes to{' '}
            {dirty.map((f, i) => (
              <span key={f.file}>
                {i > 0 && ', '}
                <code className="text-xs">{f.file}</code>
              </span>
            ))}
          </>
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
          disabled={saving || dirty.length === 0}
        >
          {saving && <Loader2Icon className="animate-spin" />} Save
        </Button>
      </div>
    </div>
  )
}
