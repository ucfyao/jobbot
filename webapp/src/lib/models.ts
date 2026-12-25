import type { Program, SettingsValues, Stopped } from '@/api/types'
import { STEPS, type StepId } from '@/lib/steps'

export const PROGRAMS: Record<Program, string> = { claude: 'Claude', codex: 'Codex' }
export const programName = (id: string) => PROGRAMS[id as Program] ?? id

/** The names Claude takes for its latest models. */
export const CLAUDE_MODELS = ['opus', 'sonnet', 'haiku']

const modelName = (model: string) => (CLAUDE_MODELS.includes(model) ? model.charAt(0).toUpperCase() + model.slice(1) : model)

/** "Claude · Opus", or "Codex" when the program chooses the model itself. */
export const callText = (program: string, model: string | null) => (model ? `${programName(program)} · ${modelName(model)}` : programName(program))

/** The model a program is really given: one of the other program is left out (llm/client.py model_for). */
export function modelFor(program: Program, model: string | null): string {
  const others = program === 'codex' ? /claude|^(sonnet|opus|haiku|fable)\b/i : /^(gpt|codex|o\d)/i
  return model === null || others.test(model) ? '' : model
}

export interface Routing {
  program: Program
  model: string // '': the program's own default
  byDefault: boolean // it follows the default model
}

/** What a call goes to, as llm/client.py route says it. 'default': what the calls without a model of their own go to. */
export function routing(settings: SettingsValues, call: string): Routing {
  const usual = settings.models.default
  const { provider = null, model = null } = settings.models[call] ?? {}
  const program = provider ?? usual.provider ?? 'claude'
  const own = modelFor(program, model)
  const byDefault = provider === null && own === ''
  return { program, model: byDefault ? modelFor(program, usual.model) : own, byDefault }
}

/** The programs at their subscription limit that these steps would call. */
export function stoppedFor(steps: StepId[], settings: SettingsValues, stopped: Stopped[]): Stopped[] {
  const calls = STEPS.filter((step) => steps.includes(step.id)).flatMap((step) => step.calls)
  const used = calls.filter((call) => settings.models[call]?.calls_a_day !== 0).map((call) => routing(settings, call).program)
  return stopped.filter(({ program }) => used.includes(program))
}

/** "16:20", with the day when that is not today. */
export function resetText(value: string): string {
  const at = new Date(value)
  const clock = at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  if (at.toDateString() === new Date().toDateString()) return clock
  const days = (at.getTime() - Date.now()) / 86_400_000
  return days < 6 ? `${at.toLocaleDateString(undefined, { weekday: 'short' })} ${clock}` : at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
}
