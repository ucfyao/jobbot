import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Program, UsageView } from '@/api/types'
import { NumberPick } from '@/components/run/run-fields'
import { Help, Problems } from '@/components/settings/form-kit'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Config } from '@/hooks/useConfig'
import { callText, CLAUDE_MODELS, modelFor, PROGRAMS, routing } from '@/lib/models'
import { MODEL_STAGES, type StepId, STEPS } from '@/lib/steps'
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

/** The program and the model of one stage, chosen as one: they always fit together. */
function ModelPick({ stage, label, config, usage }: { stage: string; label: string; config: Config; usage: UsageView | null }) {
  const [typing, setTyping] = useState(false)
  const done = useRef(false) // Enter and Esc also take the focus away: the field is read once
  if (!config.view?.settings) return null
  const { settings, recommended_models: recommended } = config.view
  const { program, model, byDefault } = routing(settings, recommended, stage)
  const usual = settings.providers.default
  const value = byDefault ? DEFAULT : `${program}:${model}`
  const claude = program === 'claude' && !byDefault && !CLAUDE_MODELS.includes(model) ? [...CLAUDE_MODELS, model] : CLAUDE_MODELS
  const own = program === 'codex' && !byDefault ? model : '' // the Codex model that was typed

  const save = (provider: Program | null, name: string | null) => void config.saveAll('settings.yaml', { [`stages.${stage}.provider`]: provider, [`stages.${stage}.model`]: name })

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
        <SelectGroup>
          <SelectItem value={DEFAULT}>Default ({callText(usual, usual === 'claude' ? (recommended[stage] ?? '') : '')})</SelectItem>
        </SelectGroup>
        <SelectSeparator />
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

/** The program every stage uses that has none of its own. */
function DefaultProgram({ config, usage }: { config: Config; usage: UsageView | null }) {
  return (
    <Select value={config.view?.settings?.providers.default} onValueChange={(v) => void config.save('settings.yaml', 'providers.default', v)}>
      <SelectTrigger className="w-full" aria-label="Default program">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {(Object.keys(PROGRAMS) as Program[]).map((id) => (
          <SelectItem key={id} value={id} disabled={!isInstalled(usage, id)}>
            {PROGRAMS[id]}
            {!isInstalled(usage, id) && ' (not installed)'}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

// One line on a wide pane; on a narrow one the model goes under the name, where its text has room.
const LINE = 'grid grid-cols-[minmax(0,1fr)_8.5rem] items-center gap-x-3 gap-y-1.5 @lg/models:grid-cols-[minmax(0,1fr)_14rem_8.5rem]'

/** The model of each stage of these steps, and its calls: those made today and how many it may make. With several steps, the default program comes first. */
export function ModelRows({ steps, config, usage }: { steps: StepId[]; config: Config; usage: UsageView | null }) {
  const settings = config.view?.settings
  if (!settings) return null
  return (
    <div className="@container/models text-sm">
      {steps.length > 1 && (
        <div className={cn(LINE, 'mb-4')}>
          <div className="min-w-0 @max-lg/models:col-span-full">
            Default program
            <Problems errors={config.problemsAt('providers.default')} />
          </div>
          <div className="min-w-0 @max-lg/models:col-span-full">
            <DefaultProgram config={config} usage={usage} />
          </div>
        </div>
      )}
      <div className={cn(LINE, 'mb-2')}>
        <span className="@max-lg/models:hidden" />
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Model <Help of="Model" text={config.help('settings.stages.model')} />
        </span>
        <span className="ml-auto flex w-20 items-center justify-between text-xs whitespace-nowrap text-muted-foreground">
          Calls a day <Help of="Calls a day" text={config.help('settings.stages.calls_a_day')} />
        </span>
      </div>
      {steps.map((step) => (
        <div key={step} className="space-y-3 @lg/models:space-y-2">
          {steps.length > 1 && <h3 className="mt-4 text-xs font-medium text-muted-foreground">{STEPS.find((s) => s.id === step)?.title}</h3>}
          {MODEL_STAGES.filter((stage) => stage.step === step).map(({ id, title }) => {
            const cap = settings.stages[id]?.calls_a_day ?? 0
            const used = usage?.calls_today[id] ?? 0
            return (
              <div key={id} role="group" aria-label={title} className={LINE}>
                <div className="min-w-0">
                  {title}
                  <Problems errors={config.problemsAt(`stages.${id}`)} />
                </div>
                <div className="min-w-0 @max-lg/models:order-last @max-lg/models:col-span-full">
                  <ModelPick stage={id} label={title} config={config} usage={usage} />
                </div>
                <div className="flex items-center justify-end gap-1.5">
                  {(cap > 0 || used > 0) && (
                    <span className={cn('text-muted-foreground tabular-nums', cap > 0 && used >= cap && 'text-amber-700 dark:text-amber-400')} title={`${used} today`}>
                      {used} /
                    </span>
                  )}
                  <div className="w-20 shrink-0">
                    <NumberPick tight label={`Calls a day: ${title}`} value={cap} options={[0, 10, 20, 50, 100, 200]} min={0} max={1000} text={(n) => (n === 0 ? 'Off' : String(n))} onChange={(n) => void config.save('settings.yaml', `stages.${id}.calls_a_day`, n)} />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
