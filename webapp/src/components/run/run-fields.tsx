import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Help, Problems, TagInput } from '@/components/settings/form-kit'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { Config } from '@/hooks/useConfig'
import { cn } from '@/lib/utils'

/** Darker than the usual edge of a box, which is hard to see on white. */
export const TICK = 'border-muted-foreground'

/** The name of a setting. The `?` stays with its last word when the name wraps. */
function Name({ title, help, htmlFor }: { title: string; help?: string; htmlFor?: string }) {
  const cut = title.lastIndexOf(' ') + 1
  const Text = htmlFor ? 'label' : 'span'
  return (
    <span className="text-sm">
      {cut > 0 && <Text htmlFor={htmlFor}>{title.slice(0, cut)}</Text>}
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
        <Text htmlFor={htmlFor}>{title.slice(cut)}</Text>
        <Help of={title} text={help} />
      </span>
    </span>
  )
}

interface RowProps {
  title: string
  help?: string
  hint?: React.ReactNode // about the value as it is now; what the setting is for goes in `help`
  htmlFor?: string // the field the name belongs to
  layout?: 'columns' | 'switch' | 'wide' // `switch`: as wide as it is, at the right edge; `wide`: under the name
  errors?: { message: string }[]
  children: React.ReactNode
}

/** One setting: its name on the left, its control on the right. On a phone the control goes under the name, but a switch stays beside it. */
export function Row({ title, help, hint, htmlFor, layout = 'columns', errors = [], children }: RowProps) {
  const name = <Name {...{ title, help, htmlFor }} />
  const below = (
    <>
      {hint && <div className="text-xs text-muted-foreground">{hint}</div>}
      <Problems errors={errors} />
    </>
  )
  if (layout === 'switch')
    return (
      <div className="flex items-center justify-between gap-4 py-1.5">
        <div className="flex min-h-8 min-w-0 flex-col justify-center pointer-coarse:min-h-11">
          {name}
          {below}
        </div>
        {children}
      </div>
    )
  const columns = layout === 'columns'
  return (
    <div className={cn('py-1.5', columns && 'sm:grid sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-x-3')}>
      {/* As high as a control, so that the name is level with its first line. */}
      <div className={cn('mb-1.5', columns && 'sm:mb-0 sm:py-1.5 sm:pointer-coarse:py-3')}>{name}</div>
      <div className="flex min-w-0 flex-col gap-1">
        {children}
        {below}
      </div>
    </div>
  )
}

type ButtonProps = { onClick: () => void; 'aria-expanded'?: boolean; 'aria-label'?: string }

interface ButtonRowProps extends Omit<RowProps, 'layout' | 'htmlFor' | 'children'>, ButtonProps {
  status?: string
  action: string
}

/** Something set up elsewhere, or further down: how it stands, and the button that goes there. */
export function ButtonRow({ status, action, title, help, hint, errors, ...button }: ButtonRowProps) {
  return (
    <Row {...{ title, help, hint, errors }}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 text-sm text-muted-foreground">{status}</span>
        <Button variant="outline" {...button}>
          {action}
        </Button>
      </div>
    </Row>
  )
}

interface TicksProps<T extends string> {
  label: string
  options: readonly { id: T; title: string }[]
  ticked: readonly string[]
  disabled?: (id: T) => boolean
  onChange: (ticked: T[]) => void
}

/** Several of a few things, each with a box to tick. */
export function Ticks<T extends string>({ label, options, ticked, disabled, onChange }: TicksProps<T>) {
  return (
    <div role="group" aria-label={label} className="grid grid-cols-2 gap-x-2">
      {options.map(({ id, title }) => (
        <Label key={id} className="min-h-8 cursor-pointer gap-2.5 font-normal pointer-coarse:min-h-11">
          <Checkbox className={TICK} checked={ticked.includes(id)} disabled={disabled?.(id)} onCheckedChange={() => onChange(options.map((o) => o.id).filter((other) => (other === id) !== ticked.includes(other)))} />
          {title}
        </Label>
      ))}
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
      <SelectContent position="popper">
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
    <Row title={title} help={explain ? config.help(`settings.${path}`) : undefined} errors={config.problemsAt(path)}>
      <TagInput aria-label={title} placeholder={placeholder} value={value} onChange={(v) => void config.save('settings.yaml', path, v)} />
    </Row>
  )
}

export function SwitchRow({ config, path, value, title, hint, explain }: SettingProps & { value: boolean }) {
  return (
    <Row title={title} help={explain ? config.help(`settings.${path}`) : undefined} hint={hint} layout="switch" errors={config.problemsAt(path)}>
      <Switch checked={value} onCheckedChange={(on) => config.save('settings.yaml', path, on)} aria-label={title} />
    </Row>
  )
}
