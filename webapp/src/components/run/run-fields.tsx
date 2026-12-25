import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Help, Problems, TagInput } from '@/components/settings/form-kit'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { Config } from '@/hooks/useConfig'
import { cn } from '@/lib/utils'

interface RowProps {
  title: string
  help?: string
  hint?: React.ReactNode // about the value as it is now; what the setting is for goes in `help`
  wide?: boolean // the control under the name
  errors?: { message: string }[]
  children: React.ReactNode
}

/** One setting: what it is on the left, its control on the right (or under it, when `wide`). */
export function Row({ title, help, hint, wide, errors = [], children }: RowProps) {
  return (
    <div className={cn('py-2', !wide && 'grid grid-cols-[minmax(0,1fr)_10.5rem] items-center gap-4')}>
      <div className={cn(wide && 'mb-2')}>
        <div className="flex items-center gap-1.5 text-sm">
          {title}
          <Help of={title} text={help} />
        </div>
        {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
        {!wide && <Problems errors={errors} />}
      </div>
      <div className={cn(!wide && 'flex justify-end')}>{children}</div>
      {wide && <Problems errors={errors} />}
    </div>
  )
}

const CUSTOM = 'custom'

/** A number picked from common values, or typed: Enter or leaving the field saves it, Esc does not. */
export function NumberPick({ label, value, options, min, max, text, disabled, tight, onChange }: { label: string; value: number; options: number[]; min: number; max: number; text: (n: number) => string; disabled?: boolean; tight?: boolean /* no room for the range beside it */; onChange: (n: number) => void }) {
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
        {!tight && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {min}–{max}
          </span>
        )}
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

interface SettingProps {
  config: Config
  path: string // in settings.yaml
  title: string
  hint?: React.ReactNode
  explain?: boolean // a `?` with what settings.yaml says about it; only when that says more than the title
}

/** A number in settings.yaml, by its path. */
export function NumberRow({ config, path, value, title, hint, explain, disabled, ...pick }: SettingProps & { value: number; disabled?: boolean; options: number[]; min: number; max: number; text: (n: number) => string }) {
  return (
    <Row title={title} help={explain ? config.help(`settings.${path}`) : undefined} hint={hint} errors={config.problemsAt(path)}>
      <NumberPick label={title} value={value} disabled={disabled} onChange={(n) => config.save('settings.yaml', path, n)} {...pick} />
    </Row>
  )
}

/** A list of words in settings.yaml, by its path. */
export function TagsRow({ config, path, value, title, explain, placeholder }: SettingProps & { value: string[]; placeholder: string }) {
  return (
    <Row title={title} wide help={explain ? config.help(`settings.${path}`) : undefined} errors={config.problemsAt(path)}>
      <TagInput aria-label={title} placeholder={placeholder} value={value} onChange={(v) => void config.save('settings.yaml', path, v)} />
    </Row>
  )
}

export function SwitchRow({ config, path, value, title, hint, explain }: SettingProps & { value: boolean }) {
  return (
    <Row title={title} help={explain ? config.help(`settings.${path}`) : undefined} hint={hint} errors={config.problemsAt(path)}>
      <Switch checked={value} onCheckedChange={(on) => config.save('settings.yaml', path, on)} aria-label={title} />
    </Row>
  )
}
