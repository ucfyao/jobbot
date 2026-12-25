import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Program, UsageView } from '@/api/types'
import { NumberPick, Row } from '@/components/run/run-fields'
import { Help, Problems } from '@/components/settings/form-kit'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Config } from '@/hooks/useConfig'
import { callText, CLAUDE_MODELS, modelFor, routing } from '@/lib/models'
import { titleOf } from '@/lib/steps'
import { cn } from '@/lib/utils'

const DEFAULT = 'default'
const CUSTOM = 'custom'

/** Whether a program is on this computer; taken as there until the server has said. */
const isInstalled = (usage: UsageView | null, id: Program) => usage?.programs.find((p) => p.id === id)?.installed ?? true

/** The program and the model of one call, chosen as one: they always fit together. Every other call can follow 'default'. */
function ModelPick({ call, label, inTable, config, usage }: { call: string; label: string; inTable?: boolean /* under the default model, which needs no naming again */; config: Config; usage: UsageView | null }) {
  const [typing, setTyping] = useState(false)
  const done = useRef(false) // Enter and Esc also take the focus away: the field is read once
  if (!config.view?.settings) return null
  const { settings } = config.view
  const { program, model, byDefault } = routing(settings, call)
  const usual = routing(settings, 'default')
  const value = byDefault ? DEFAULT : `${program}:${model}`
  const claude = program === 'claude' && !byDefault && !CLAUDE_MODELS.includes(model) ? [...CLAUDE_MODELS, model] : CLAUDE_MODELS
  const own = program === 'codex' && !byDefault ? model : '' // the Codex model that was typed

  const save = (provider: Program | null, name: string | null) => void config.saveAll('settings.yaml', { [`models.${call}.provider`]: provider, [`models.${call}.model`]: name })

  function choose(next: string) {
    if (next === DEFAULT) return save(null, null)
    if (next === CUSTOM) {
      done.current = false
      return setTyping(true)
    }
    const at = next.indexOf(':')
    save(next.slice(0, at) as Program, next.slice(at + 1) || null)
  }

  function finish(typed: string | null) {
    if (done.current) return
    done.current = true
    setTyping(false)
    const name = typed?.trim()
    if (!name || name === own) return
    if (!modelFor('codex', name)) return void toast.error(`${name} is a Claude model`)
    save('codex', name)
  }

  if (typing)
    return (
      <Input
        autoFocus
        data-escape="own"
        defaultValue={own}
        placeholder="Codex model"
        aria-label={`Codex model: ${label}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) finish(e.currentTarget.value)
          else if (e.key === 'Escape') finish(null)
        }}
        onBlur={(e) => finish(e.target.value)}
      />
    )
  const missing = (id: Program) => !isInstalled(usage, id)
  return (
    <Select value={value} onValueChange={choose}>
      {/* What it shows is the text of the option that is chosen, word for word. */}
      <SelectTrigger className={cn('w-full min-w-0', inTable && byDefault && 'text-muted-foreground')} aria-label={`Model: ${label}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {call !== DEFAULT && (
          <>
            <SelectGroup>
              <SelectItem value={DEFAULT}>{inTable ? 'Default' : `Default (${callText(usual.program, usual.model)})`}</SelectItem>
            </SelectGroup>
            <SelectSeparator />
          </>
        )}
        <SelectGroup>
          {missing('claude') && <SelectLabel>Claude is not installed</SelectLabel>}
          {claude.map((name) => (
            <SelectItem key={name} value={`claude:${name}`} disabled={missing('claude')}>
              {callText('claude', name)}
            </SelectItem>
          ))}
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          {missing('codex') && <SelectLabel>Codex is not installed</SelectLabel>}
          {['', ...(own ? [own] : [])].map((name) => (
            <SelectItem key={name} value={`codex:${name}`} disabled={missing('codex')}>
              {callText('codex', name)}
            </SelectItem>
          ))}
          <SelectItem value={CUSTOM} disabled={missing('codex')}>
            Codex · Custom…
          </SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

const CALLS = [0, 10, 20, 50, 100, 200]

/** The model of each of these calls and how often it may be made, as settings among the others of a step. */
export function CallRows({ calls, title, config, usage }: { calls: string[]; title?: string /* when the name of the call says no more than the step's */; config: Config; usage: UsageView | null }) {
  const settings = config.view?.settings
  if (!settings) return null
  return calls.map((call) => {
    const cap = settings.models[call]?.calls_a_day ?? 0
    const label = titleOf(call)
    return (
      <Row key={call} title={title ?? label} hint={usedText(usage?.calls_today[call] ?? 0, cap)} errors={config.problemsAt(`models.${call}`)}>
        <div className="grid grid-cols-[minmax(0,1fr)_6.75rem] gap-1.5">
          <ModelPick call={call} label={label} config={config} usage={usage} />
          <NumberPick tight label={`Calls a day: ${label}`} value={cap} options={CALLS} min={0} max={1000} text={(n) => (n === 0 ? 'Off' : `${n} a day`)} onChange={(n) => void config.save('settings.yaml', `models.${call}.calls_a_day`, n)} />
        </div>
      </Row>
    )
  })
}

/** The calls made today, only once a run may not have enough left. */
function usedText(used: number, cap: number) {
  if (cap === 0 || used <= cap * 0.8) return undefined
  if (used < cap) return `${used} of ${cap} used today`
  return <span className="text-amber-700 dark:text-amber-400">All {cap} used today</span>
}

// One line on a wide pane; on a narrow one the model goes under the name, where its text has room.
const LINE = 'grid grid-cols-[minmax(0,1fr)_3rem_6rem] items-center gap-x-2 gap-y-1.5 py-1.5 @lg/models:grid-cols-[minmax(0,1fr)_13rem_4rem_6rem]'
const MODEL = 'min-w-0 @max-lg/models:order-last @max-lg/models:col-span-full'
const HEAD = 'flex items-center gap-1.5 pl-[11px] whitespace-nowrap' // over the text in the fields, not their border

/** The table in Settings: the default model, then the model of each call, how often it was made today and how often it may
 *  be. The calls are the lines of `models` in settings.yaml. */
export function ModelRows({ config, usage }: { config: Config; usage: UsageView | null }) {
  const settings = config.view?.settings
  if (!settings) return null
  const rows = Object.entries(settings.models).flatMap(([call, { calls_a_day: cap }]) => (cap !== null ? [{ call, cap, title: titleOf(call) }] : []))
  return (
    <div className="@container/models divide-y text-sm">
      <div className={cn(LINE, 'pt-0 text-xs text-muted-foreground')}>
        <span>Task</span>
        <span className={cn(HEAD, MODEL)}>
          Model <Help of="Model" text={config.help('settings.models.model')} />
        </span>
        <span className="text-right whitespace-nowrap">Today /</span>
        <span className={HEAD}>
          Limit <Help of="Limit" text={config.help('settings.models.calls_a_day')} />
        </span>
      </div>
      <div role="group" aria-label="Default model" className={LINE}>
        <div className="min-w-0">
          Default model
          <Problems errors={config.problemsAt('models.default')} />
        </div>
        <div className={MODEL}>
          <ModelPick call={DEFAULT} label="Default" config={config} usage={usage} />
        </div>
      </div>
      {rows.map(({ call, cap, title }) => {
        const used = usage?.calls_today[call] ?? 0
        return (
          <div key={call} role="group" aria-label={title} className={LINE}>
            <div className="min-w-0">
              {title}
              <Problems errors={config.problemsAt(`models.${call}`)} />
            </div>
            <div className={MODEL}>
              <ModelPick call={call} label={title} inTable config={config} usage={usage} />
            </div>
            <span className="text-right whitespace-nowrap text-muted-foreground tabular-nums">
              {(cap > 0 || used > 0) && (
                <>
                  <span className="sr-only">Calls today: </span>
                  <span className={cn(cap > 0 && used >= cap && 'font-medium text-amber-700 dark:text-amber-400')}>{used}</span> /
                </>
              )}
            </span>
            <NumberPick tight label={`Calls a day: ${title}`} value={cap} options={CALLS} min={0} max={1000} text={(n) => (n === 0 ? 'Off' : String(n))} onChange={(n) => void config.save('settings.yaml', `models.${call}.calls_a_day`, n)} />
          </div>
        )
      })}
    </div>
  )
}
