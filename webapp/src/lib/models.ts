import type { ConfigView, Program, SettingsValues, Stopped } from '@/api/types'
import { MODEL_STAGES, type StepId } from '@/lib/steps'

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
  byDefault: boolean // it follows the default program
}

/** What a stage's calls go to, as llm/client.py route says it. */
export function routing(settings: SettingsValues, recommended: ConfigView['recommended_models'], stage: string): Routing {
  const { provider = null, model = null } = settings.stages[stage] ?? {}
  const program = provider ?? settings.providers.default
  const best = program === 'claude' ? (recommended[stage] ?? '') : ''
  const own = modelFor(program, model)
  return { program, model: own || best, byDefault: provider === null && (own === '' || own === best) }
}

/** The programs at their subscription limit that these steps would call. */
export function stoppedFor(steps: StepId[], settings: SettingsValues, stopped: Stopped[]): Stopped[] {
  const used = MODEL_STAGES.filter(({ id, step }) => steps.includes(step) && settings.stages[id]?.calls_a_day !== 0).map(({ id }) => settings.stages[id]?.provider ?? settings.providers.default)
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
