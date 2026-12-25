import { useState } from 'react'
import type { Overview, SettingsValues } from '@/api/types'
import { CallsRow, ModelRow, More, NumberRow, Pick, Row, SwitchRow } from '@/components/run/run-fields'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { RunConfig } from '@/hooks/useRunConfig'
import { type RunChoice, waiting } from '@/lib/steps'

// The same rule as the server's Settings.paper.
const LETTER = new Set(['united states', 'united states of america', 'usa', 'us', 'canada'])
const autoPaper = (country: string) => (LETTER.has(country.trim().toLowerCase()) ? 'Letter' : 'A4')

interface Props {
  config: RunConfig
  settings: SettingsValues
  overview: Overview | null
}

const SCORES = [60, 65, 70, 75, 80]
const HIGH_SCORES = [75, 80, 85, 90, 95]
const andUp = (n: number) => `${n} and up`
const upTo = (n: number) => `Up to ${n}`
const days = (n: number) => `${n} days`

export function ScorePane({ config, settings, overview }: Props) {
  const { gate } = settings
  const masters = config.view?.files.filter((f) => f.name.startsWith('masters/')).map((f) => f.name.slice(8, -3)) ?? []
  const usual = masters.includes('main') ? 'main' : (masters[0] ?? 'none') // the same rule as the server's baseline
  return (
    <div>
      <NumberRow config={config} path="gate.match_threshold" value={gate.match_threshold} title="Passing score" options={SCORES} min={0} max={100} text={andUp} />
      <SwitchRow config={config} path="gate.drop_high_ghost_risk" value={gate.drop_high_ghost_risk} title="Leave out likely ghost jobs" />
      <Row title="CV to compare with" hint={masters.length > 1 && 'For searches that name no CV of their own (Find jobs → a search)'} errors={config.problemsAt('gate.baseline_master')}>
        <Pick
          label="CV to compare with"
          value={gate.baseline_master || '-default'}
          options={[['-default', `Default (${usual})`], ...masters.map((m): [string, string] => [m, m])]}
          onChange={(v) => config.save('settings.yaml', 'gate.baseline_master', v === '-default' ? '' : v)}
        />
      </Row>
      <More>
        <ModelRow {...{ config, settings, overview }} stage="score" title="Model" />
      </More>
    </div>
  )
}

export function DraftPane({ config, settings, overview }: Props) {
  const { gate, draft } = settings
  return (
    <div>
      <NumberRow config={config} path="gate.max_drafts_per_run" value={gate.max_drafts_per_run} title="CVs per run" options={[5, 10, 15, 20, 30]} min={0} max={200} text={upTo} />
      <Row title="Fact check" hint={draft.validation_mode === 'lenient' && 'Invented facts are not looked for'} errors={config.problemsAt('draft.validation_mode')}>
        <Pick
          label="Fact check"
          value={draft.validation_mode}
          options={[
            ['strict', 'Strict'],
            ['normal', 'Normal'],
            ['lenient', 'Lenient'],
          ]}
          onChange={(v) => config.save('settings.yaml', 'draft.validation_mode', v)}
        />
      </Row>
      <More>
        <NumberRow config={config} path="draft.max_retries" value={draft.max_retries} title="Try again, at most" options={[0, 1, 2, 3, 4, 5]} min={0} max={5} text={(n) => (n === 1 ? '1 time' : `${n} times`)} />
        <Row title="Paper" hint={draft.paper === 'auto' && `${autoPaper(settings.search.where.country)} for ${settings.search.where.country || 'an unset country'}`} errors={config.problemsAt('draft.paper')}>
          <Pick
            label="Paper"
            value={draft.paper}
            options={[
              ['auto', 'By country'],
              ['A4', 'A4'],
              ['Letter', 'Letter'],
            ]}
            onChange={(v) => config.save('settings.yaml', 'draft.paper', v)}
          />
        </Row>
        <ModelRow {...{ config, settings, overview }} stage="draft" title="Writing model" />
        <ModelRow {...{ config, settings, overview }} stage="judge" title="Checking model" />
      </More>
    </div>
  )
}

export function ApprovePane({ config, settings, overview, ticked, onReview }: Props & { ticked: boolean; onReview: () => void }) {
  const drafts = waiting('approve', overview)
  return (
    <div>
      <NumberRow
        config={config}
        path="gate.approve_min_score"
        value={settings.gate.approve_min_score}
        title="Approve from score"
        disabled={!ticked}
        options={HIGH_SCORES}
        min={0}
        max={100}
        text={andUp}
      />
      <Row title={drafts.text}>
        <Button variant="outline" className="w-full" disabled={drafts.count === 0} onClick={onReview}>
          Review them
        </Button>
      </Row>
    </div>
  )
}

export function CoverPane({ config, settings, overview }: Props) {
  return (
    <div>
      <SwitchRow config={config} path="draft.cover_on_ready" value={settings.draft.cover_on_ready} title="Write it when I say Apply to a job" />
      <More>
        <ModelRow {...{ config, settings, overview }} stage="cover" title="Model" />
      </More>
    </div>
  )
}

export function ApplyPane({ config, settings, overview, choice, onChoice }: Props & { choice: RunChoice; onChoice: (change: Partial<RunChoice>) => void }) {
  const { submit, quota } = settings
  const [asking, setAsking] = useState(false)
  const which = `Scores of ${submit.auto_min_score} and up${submit.auto_require_no_risk_flags ? ' with nothing to check' : ', even with something to check,'}`
  return (
    <div>
      <NumberRow config={config} path="submit.max_per_run" value={submit.max_per_run} title="Applications per run" options={[1, 3, 5, 10, 20]} min={1} max={50} text={upTo} />
      <Row title="When a form is filled in" hint={choice.dryRun ? 'Nothing is sent' : submit.auto_submit ? `${which} are sent without asking` : undefined}>
        <Pick
          label="When a form is filled in"
          value={choice.dryRun ? 'dry' : 'ask'}
          options={[
            ['ask', submit.auto_submit ? 'Send' : 'Ask me, then send'],
            ['dry', 'Dry run, send nothing'],
          ]}
          onChange={(v) => onChoice({ dryRun: v === 'dry' })}
        />
      </Row>
      <Row title="Send without asking" hint={submit.auto_submit ? `On: ${which.toLowerCase()} are sent at once` : undefined} errors={config.problemsAt('submit.auto_submit')}>
        <Switch
          checked={submit.auto_submit}
          onCheckedChange={(on) => {
            if (on) setAsking(true)
            else config.save('settings.yaml', 'submit.auto_submit', false)
          }}
          aria-label="Send without asking"
        />
      </Row>
      {asking && !submit.auto_submit && (
        <div role="alert" className="my-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <p className="font-medium">Send applications without asking you?</p>
          <p className="mt-1 text-muted-foreground">{which} are sent at once. A sent application cannot be taken back.</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="outline" autoFocus onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setAsking(false)
                config.save('settings.yaml', 'submit.auto_submit', true)
              }}
            >
              Turn on
            </Button>
          </div>
        </div>
      )}
      {submit.auto_submit && (
        <NumberRow config={config} path="submit.auto_min_score" value={submit.auto_min_score} title="Send from score" options={HIGH_SCORES} min={0} max={100} text={andUp} />
      )}
      <More>
        <NumberRow config={config} path="quota.agent_max_steps" value={quota.agent_max_steps} title="Browser steps per form" options={[40, 60, 80, 100]} min={1} max={500} text={upTo} />
        <ModelRow {...{ config, settings, overview }} stage="apply" title="Form model" />
        <ModelRow {...{ config, settings, overview }} stage="answer" title="Answer model" />
      </More>
    </div>
  )
}

export function TrackPane({ config, settings, overview }: Props) {
  const { track, mail } = settings
  return (
    <div>
      <NumberRow config={config} path="track.follow_up_days" value={track.follow_up_days} title="Remind me to follow up after" options={[7, 10, 14, 21]} min={1} max={180} text={days} />
      <NumberRow config={config} path="track.ghost_days" value={track.ghost_days} title="Mark as ghosted after" options={[14, 21, 30, 45]} min={1} max={365} text={days} />
      <More>
        <NumberRow config={config} path="mail.search_days" value={mail.search_days} title="Read emails from" options={[30, 60, 90, 180]} min={1} max={365} text={(n) => `The last ${n} days`} />
        <NumberRow config={config} path="mail.auto_confidence" value={mail.auto_confidence} title="Update a status when this sure" options={[90, 95, 99]} min={50} max={100} text={(n) => `${n}% and up`} />
        <NumberRow config={config} path="mail.max_messages" value={mail.max_messages} title="Emails per read" options={[50, 100, 200]} min={1} max={500} text={upTo} />
        <CallsRow {...{ config, settings, overview }} stage="mail" title="Model" />
      </More>
    </div>
  )
}

export function ModelsPane({ config, settings }: Omit<Props, 'overview'>) {
  const { providers } = settings
  return (
    <div>
      <Row title="Use" errors={config.problemsAt('providers.default')}>
        <Pick
          label="Default CLI"
          value={providers.default}
          options={[
            ['claude', 'Claude'],
            ['codex', 'Codex'],
          ]}
          onChange={(v) => config.save('settings.yaml', 'providers.default', v)}
        />
      </Row>
      <NumberRow config={config} path="providers.timeout_s" value={providers.timeout_s} title="Time limit per call" options={[300, 600, 900, 1200]} min={30} max={3600} text={(n) => (n % 60 ? `${n} seconds` : `${n / 60} minutes`)} />
    </div>
  )
}
