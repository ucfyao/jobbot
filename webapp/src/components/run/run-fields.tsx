import { ChevronRightIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Overview, SettingsValues } from '@/api/types'
import { Problems } from '@/components/settings/form-kit'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { RunConfig } from '@/hooks/useRunConfig'
import { cn } from '@/lib/utils'

/** One setting: what it is on the left, its control on the right (or under it, when `wide`). */
export function Row({ title, hint, wide, errors = [], children }: { title: string; hint?: React.ReactNode; wide?: boolean; errors?: { message: string }[]; children: React.ReactNode }) {
  return (
    <div className={cn('py-2', !wide && 'grid grid-cols-[minmax(0,1fr)_10.5rem] items-center gap-4')}>
      <div className={cn(wide && 'mb-2')}>
        <div className="text-sm">{title}</div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        {!wide && <Problems errors={errors} />}
      </div>
      <div className={cn(!wide && 'flex justify-end')}>{children}</div>
      {wide && <Problems errors={errors} />}
    </div>
  )
}

export function More({ children }: { children: React.ReactNode }) {
  return (
    <details className="group">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md py-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" /> More
      </summary>
      <div>{children}</div>
    </details>
  )
}

const CUSTOM = 'custom'

/** A number picked from common values, or typed: Enter or leaving the field saves it, Esc does not. */
export function NumberPick({ label, value, options, min, max, text, disabled, onChange }: { label: string; value: number; options: number[]; min: number; max: number; text: (n: number) => string; disabled?: boolean; onChange: (n: number) => void }) {
  const [typing, setTyping] = useState(false)
  const done = useRef(false) // Enter and Esc also take the focus away: the field is read once

  function finish(typed: string | null) {
    if (done.current) return
    done.current = true
    setTyping(false)
    if (typed === null || typed.trim() === '' || Number.isNaN(Number(typed))) return
    const n = Math.min(max, Math.max(min, Math.round(Number(typed))))
    if (n !== Number(typed)) toast.info(`Set to ${n}: the range is ${min} to ${max}`)
    if (n !== value) onChange(n)
  }

  if (typing)
    return (
      <div className="flex w-full items-center gap-2">
        <Input
          autoFocus
          data-escape="own"
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          defaultValue={value}
          aria-label={`${label}, ${min} to ${max}`}
          className="w-20"
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') finish(e.currentTarget.value)
            else if (e.key === 'Escape') finish(null)
          }}
          onBlur={(e) => finish(e.target.value)}
        />
        <span className="text-xs text-muted-foreground tabular-nums">
          {min}–{max}
        </span>
      </div>
    )
  return (
    <Select
      value={String(value)}
      disabled={disabled}
      onValueChange={(v) => {
        if (v !== CUSTOM) return onChange(Number(v))
        done.current = false
        setTyping(true)
      }}
    >
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {[...new Set([...options, value])]
          .sort((a, b) => a - b)
          .map((n) => (
            <SelectItem key={n} value={String(n)}>
              {text(n)}
            </SelectItem>
          ))}
        <SelectSeparator />
        <SelectItem value={CUSTOM}>Custom…</SelectItem>
      </SelectContent>
    </Select>
  )
}

export function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([id, title]) => (
          <SelectItem key={id} value={id}>
            {title}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** A text field saved when it is left, or with Enter. */
export function TextSave({ label, value, placeholder, required, className, onSave }: { label: string; value: string; placeholder?: string; required?: boolean; className?: string; onSave: (v: string) => void }) {
  const save = (field: HTMLInputElement) => {
    const text = field.value.trim()
    if (required && !text) field.value = value
    else if (text !== value) onSave(text)
  }
  return (
    <Input
      key={value} // a value changed elsewhere (undo, a refused save) replaces the text
      aria-label={label}
      placeholder={placeholder}
      defaultValue={value}
      className={className}
      onKeyDown={(e) => e.key === 'Enter' && save(e.currentTarget)}
      onBlur={(e) => save(e.target)}
    />
  )
}

/** A number in settings.yaml, by its path. */
export function NumberRow({ config, path, value, title, hint, disabled, ...pick }: { config: RunConfig; path: string; value: number; title: string; hint?: React.ReactNode; disabled?: boolean; options: number[]; min: number; max: number; text: (n: number) => string }) {
  return (
    <Row title={title} hint={hint} errors={config.problemsAt(path)}>
      <NumberPick label={title} value={value} disabled={disabled} onChange={(n) => config.save('settings.yaml', path, n)} {...pick} />
    </Row>
  )
}

export function SwitchRow({ config, path, value, title, hint }: { config: RunConfig; path: string; value: boolean; title: string; hint?: React.ReactNode }) {
  return (
    <Row title={title} hint={hint} errors={config.problemsAt(path)}>
      <Switch checked={value} onCheckedChange={(on) => config.save('settings.yaml', path, on)} aria-label={title} />
    </Row>
  )
}

interface StageProps {
  config: RunConfig
  settings: SettingsValues
  overview: Overview | null
  stage: string
  title: string
}

const perDay = (n: number) => `${n} a day`

function Calls({ config, settings, stage, title }: Omit<StageProps, 'overview'>) {
  return (
    <NumberPick
      label={`${title}: calls a day`}
      value={settings.quota.daily_calls[stage] ?? 0}
      options={[10, 20, 50, 80, 100]}
      min={0}
      max={1000}
      text={perDay}
      onChange={(n) => config.save('settings.yaml', `quota.daily_calls.${stage}`, n)}
    />
  )
}

const usedToday = (overview: Overview | null, stage: string) => (overview?.calls_today[stage] ? `${overview.calls_today[stage]} calls used today` : undefined)

/** How many model calls a stage may make a day. */
export function CallsRow({ overview, ...stage }: StageProps) {
  return (
    <Row title={stage.title} hint={usedToday(overview, stage.stage)} errors={stage.config.problemsAt(`quota.daily_calls.${stage.stage}`)}>
      <Calls {...stage} />
    </Row>
  )
}

/** The CLI, the model and the calls a day of a stage, on one line. */
export function ModelRow({ overview, ...of }: StageProps) {
  const { config, settings, stage, title } = of
  const path = `providers.stages.${stage}`
  const { provider = null, model = null } = settings.providers.stages[stage] ?? {}
  return (
    <Row title={title} hint={usedToday(overview, stage)} wide errors={[...config.problemsAt(path), ...config.problemsAt(`quota.daily_calls.${stage}`)]}>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Pick
          label={`${title}: CLI`}
          value={provider ?? 'default'}
          options={[
            ['default', `${settings.providers.default === 'codex' ? 'Codex' : 'Claude'} (default)`],
            ['claude', 'Claude'],
            ['codex', 'Codex'],
          ]}
          onChange={(v) => config.save('settings.yaml', `${path}.provider`, v === 'default' ? null : v)}
        />
        <TextSave label={`${title}: name`} value={model ?? ''} placeholder="Its default model" className="max-sm:order-last max-sm:col-span-2" onSave={(v) => config.save('settings.yaml', `${path}.model`, v || null)} />
        <Calls {...of} />
      </div>
    </Row>
  )
}
