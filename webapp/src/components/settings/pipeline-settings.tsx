import type { SettingsValues } from '@/api/types'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { NumberInput, Problems, SaveBar, Section, useConfigForm } from './form-kit'

// Stages that call a model, in pipeline order, with what each one does.
const MODEL_STAGES: [string, string][] = [
  ['score', 'Rates each posting against your CV'],
  ['draft', 'Tailors the CV'],
  ['judge', 'Checks the tailored CV for invented facts'],
  ['cover', 'Writes the cover letter'],
  ['answer', 'Answers form questions with no fixed answer'],
  ['apply', 'Fills in application forms'],
]
const DEFAULT = '__default'

interface Props {
  values: SettingsValues | null
  masters: string[]
  onSaved: () => void
}

export function PipelineSettings({ values, masters, onSaved }: Props) {
  const form = useConfigForm('settings.yaml', values, ['gate', 'draft', 'providers', 'quota', 'track'], onSaved)
  const d = form.draft
  if (!d) return null
  const { gate, draft, providers, quota, track } = d
  const stage = (name: string) => providers.stages[name] ?? { provider: null, model: null }
  const setStage = (name: string, change: Partial<{ provider: 'claude' | 'codex' | null; model: string | null }>) => {
    const next = { ...stage(name), ...change }
    const stages = { ...providers.stages }
    if (next.provider === null && !next.model) delete stages[name]
    else stages[name] = next
    form.set('providers', { ...providers, stages })
  }

  return (
    <div className="space-y-6">
      <Section title="Which jobs get a CV" description="Every posting is scored first; only those that pass get a tailored CV.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="threshold">Lowest score to draft</FieldLabel>
            <NumberInput id="threshold" min={0} max={100} value={gate.match_threshold} onChange={(v) => form.set('gate', { ...gate, match_threshold: v })} />
            <FieldDescription>0–100.</FieldDescription>
            <Problems errors={form.problemsAt('gate.match_threshold')} />
          </Field>
          <Field>
            <FieldLabel htmlFor="max-drafts">CVs per run, at most</FieldLabel>
            <NumberInput id="max-drafts" min={0} value={gate.max_drafts_per_run} onChange={(v) => form.set('gate', { ...gate, max_drafts_per_run: v })} />
            <Problems errors={form.problemsAt('gate.max_drafts_per_run')} />
          </Field>
          <Field>
            <FieldLabel>CV that stands for you when scoring</FieldLabel>
            <Select value={gate.baseline_master || DEFAULT} onValueChange={(v) => form.set('gate', { ...gate, baseline_master: v === DEFAULT ? '' : v })}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={DEFAULT}>The first ({masters[0] ?? 'none'})</SelectItem>
                {masters.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field orientation="horizontal" className="self-end">
            <FieldContent>
              <FieldTitle>Drop likely ghost jobs</FieldTitle>
              <FieldDescription>Postings scored as high ghost risk.</FieldDescription>
            </FieldContent>
            <Switch checked={gate.drop_high_ghost_risk} onCheckedChange={(v) => form.set('gate', { ...gate, drop_high_ghost_risk: v })} aria-label="Drop likely ghost jobs" />
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Tailoring" description="How strictly a tailored CV is checked before you see it.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel>Checking</FieldLabel>
            <Select value={draft.validation_mode} onValueChange={(v) => form.set('draft', { ...draft, validation_mode: v as typeof draft.validation_mode })}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="strict">Strict</SelectItem>
                <SelectItem value="normal">Normal</SelectItem>
                <SelectItem value="lenient">Lenient</SelectItem>
              </SelectContent>
            </Select>
            <FieldDescription>Strict: banned words fail and the judge must pass. Lenient: no judge call.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="retries">Retries</FieldLabel>
            <NumberInput id="retries" min={0} max={5} value={draft.max_retries} onChange={(v) => form.set('draft', { ...draft, max_retries: v })} />
            <Problems errors={form.problemsAt('draft.max_retries')} />
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Models" description="Each stage runs through your Claude or Codex subscription CLI. Leave a field empty to use the default.">
        <Field orientation="horizontal" className="max-w-sm">
          <FieldLabel>Default CLI</FieldLabel>
          <Select value={providers.default} onValueChange={(v) => form.set('providers', { ...providers, default: v as 'claude' | 'codex' })}>
            <SelectTrigger className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="claude">Claude</SelectItem>
              <SelectItem value="codex">Codex</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <div className="divide-y rounded-lg border">
          <div className="hidden grid-cols-[1fr_8rem_10rem_6rem] gap-3 bg-muted/50 px-3 py-2 text-xs font-medium text-muted-foreground md:grid">
            <span>Stage</span>
            <span>CLI</span>
            <span>Model</span>
            <span>Calls a day</span>
          </div>
          {MODEL_STAGES.map(([name, what]) => (
            <div key={name} className="grid grid-cols-2 items-center gap-3 px-3 py-2.5 md:grid-cols-[1fr_8rem_10rem_6rem]">
              <div className="col-span-2 md:col-span-1">
                <div className="text-sm font-medium capitalize">{name}</div>
                <div className="text-xs text-muted-foreground">{what}</div>
              </div>
              <Select value={stage(name).provider ?? DEFAULT} onValueChange={(v) => setStage(name, { provider: v === DEFAULT ? null : (v as 'claude' | 'codex') })}>
                <SelectTrigger className="w-full" aria-label={`${name} CLI`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT}>Default</SelectItem>
                  <SelectItem value="claude">Claude</SelectItem>
                  <SelectItem value="codex">Codex</SelectItem>
                </SelectContent>
              </Select>
              <Input aria-label={`${name} model`} placeholder="default" value={stage(name).model ?? ''} onChange={(e) => setStage(name, { model: e.target.value || null })} />
              <NumberInput
                className="w-full"
                min={0}
                value={quota.daily_calls[name] ?? 0}
                onChange={(v) => form.set('quota', { ...quota, daily_calls: { ...quota.daily_calls, [name]: v } })}
              />
            </div>
          ))}
        </div>
        <Problems errors={[...form.problemsAt('providers'), ...form.problemsAt('quota')]} />
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="timeout">Time limit per call (seconds)</FieldLabel>
            <NumberInput id="timeout" min={30} value={providers.timeout_s} onChange={(v) => form.set('providers', { ...providers, timeout_s: v })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="steps">Browser steps per form, at most</FieldLabel>
            <NumberInput id="steps" min={1} value={quota.agent_max_steps} onChange={(v) => form.set('quota', { ...quota, agent_max_steps: v })} />
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Follow-up" description="For applications you have sent.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="follow">Remind to follow up after (days)</FieldLabel>
            <NumberInput id="follow" min={1} value={track.follow_up_days} onChange={(v) => form.set('track', { ...track, follow_up_days: v })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="ghost">Mark as ghosted after (days)</FieldLabel>
            <NumberInput id="ghost" min={1} value={track.ghost_days} onChange={(v) => form.set('track', { ...track, ghost_days: v })} />
          </Field>
        </FieldGroup>
        <Problems errors={form.problemsAt('track')} />
      </Section>

      <SaveBar forms={[{ ...form, file: 'settings.yaml' }]} />
    </div>
  )
}
