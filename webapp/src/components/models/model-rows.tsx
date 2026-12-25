import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Program, UsageView } from '@/api/types'
import { NumberPick } from '@/components/run/run-fields'
import { Help, Problems } from '@/components/settings/form-kit'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Config } from '@/hooks/useConfig'
import { callText, CLAUDE_MODELS, modelFor, PROGRAMS, routing } from '@/lib/models'
import { STEPS, type StepId, titleOf } from '@/lib/steps'
import { cn } from '@/lib/utils'

const DEFAULT = 'default'
const CUSTOM = 'custom'

/** Whether a program is on this computer; taken as there until the server has said. */
const isInstalled = (usage: UsageView | null, id: Program) => usage?.programs.find((p) => p.id === id)?.installed ?? true

const GroupLabel = ({ id, usage }: { id: Program; usage: UsageView | null }) => (
  <SelectLabel>
    {PROGRAMS[id]}
    {!isInstalled(usage, id) && ' · Not installed'}
  </SelectLabel>
)

/** The program and the model of one call, chosen as one: they always fit together. Every other call can follow 'default'. */
function ModelPick({ call, label, config, usage }: { call: string; label: string; config: Config; usage: UsageView | null }) {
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
  return (
    <Select value={value} onValueChange={choose}>
      <SelectTrigger className="w-full min-w-0" aria-label={`Model: ${label}`}>
        <SelectValue>
          <span className="truncate">{byDefault ? `Default (${callText(program, model)})` : callText(program, model)}</span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {call !== DEFAULT && (
          <>
            <SelectGroup>
              <SelectItem value={DEFAULT}>Default ({callText(usual.program, usual.model)})</SelectItem>
            </SelectGroup>
            <SelectSeparator />
          </>
        )}
        <SelectGroup>
          <GroupLabel id="claude" usage={usage} />
          {claude.map((name) => (
            <SelectItem key={name} value={`claude:${name}`} disabled={!isInstalled(usage, 'claude')}>
              {name ? callText('claude', name).replace('Claude · ', '') : 'Default model'}
            </SelectItem>
          ))}
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <GroupLabel id="codex" usage={usage} />
          <SelectItem value="codex:" disabled={!isInstalled(usage, 'codex')}>
            Default model
          </SelectItem>
          {own && (
            <SelectItem value={`codex:${own}`} disabled={!isInstalled(usage, 'codex')}>
              {own}
            </SelectItem>
          )}
          <SelectItem value={CUSTOM} disabled={!isInstalled(usage, 'codex')}>
            Custom…
          </SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

// One line on a wide pane; on a narrow one the model goes under the name, where its text has room.
const LINE = 'grid grid-cols-[minmax(0,1fr)_2.5rem_6rem] items-center gap-x-3 gap-y-1.5 @lg/models:grid-cols-[minmax(0,1fr)_13rem_2.5rem_6rem]'
const HEAD = 'flex items-center gap-1.5 pl-[11px] whitespace-nowrap' // over the text in the fields, not their border

/** The model of each call, how often it was made today and how often it may be; the calls are the lines of `models` in
 *  settings.yaml. With `step`, only those of that step; without, the default model comes first. */
export function ModelRows({ step, config, usage }: { step?: StepId; config: Config; usage: UsageView | null }) {
  const settings = config.view?.settings
  if (!settings) return null
  const inStep = STEPS.find(({ id }) => id === step)?.calls
  const rows = Object.entries(settings.models).flatMap(([call, { calls_a_day: cap }]) => (cap !== null && (inStep?.includes(call) ?? true) ? [{ call, cap, title: titleOf(call) }] : []))
  return (
    <div className="@container/models text-sm">
      {!step && (
        <div className={cn(LINE, 'mb-3 border-b pb-3')}>
          <div className="min-w-0 @max-lg/models:col-span-full">
            Default model
            <Problems errors={config.problemsAt('models.default')} />
          </div>
          <div className="min-w-0 @max-lg/models:col-span-full">
            <ModelPick call={DEFAULT} label="Default" config={config} usage={usage} />
          </div>
        </div>
      )}
      <div className={cn(LINE, 'mb-2 text-xs text-muted-foreground')}>
        <span className="@max-lg/models:hidden" />
        <span className={cn(HEAD, '@max-lg/models:pl-0')}>
          Model <Help of="Model" text={config.help('settings.models.model')} />
        </span>
        <span className="text-right">Today</span>
        <span className={HEAD}>
          Calls a day <Help of="Calls a day" text={config.help('settings.models.calls_a_day')} />
        </span>
      </div>
      <div className="space-y-3 @lg/models:space-y-2">
        {rows.map(({ call, cap, title }) => {
          const used = usage?.calls_today[call] ?? 0
          return (
            <div key={call} role="group" aria-label={title} className={LINE}>
              <div className="min-w-0">
                {title}
                <Problems errors={config.problemsAt(`models.${call}`)} />
              </div>
              <div className="min-w-0 @max-lg/models:order-last @max-lg/models:col-span-full">
                <ModelPick call={call} label={title} config={config} usage={usage} />
              </div>
              <span className={cn('text-right text-muted-foreground tabular-nums', cap > 0 && used >= cap && 'text-amber-700 dark:text-amber-400')}>{used}</span>
              <NumberPick tight label={`Calls a day: ${title}`} value={cap} options={[0, 10, 20, 50, 100, 200]} min={0} max={1000} text={(n) => (n === 0 ? 'Off' : String(n))} onChange={(n) => void config.save('settings.yaml', `models.${call}.calls_a_day`, n)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
