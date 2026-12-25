import type { Overview, SettingsValues } from '@/api/types'
import { NumberRow, Pick, Row, SwitchRow } from '@/components/run/run-fields'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { Config } from '@/hooks/useConfig'
import { type RunChoice, waiting } from '@/lib/steps'

// What people change here often. Every other setting of a step is a click away, as text with its explanation.

interface Props {
  config: Config
  settings: SettingsValues
}

const HIGH_SCORES = [75, 80, 85, 90, 95]
const andUp = (n: number) => `${n} and up`
const upTo = (n: number) => `Up to ${n}`
const days = (n: number) => `${n} days`

export function ScorePane({ config, settings: { gate } }: Props) {
  return (
    <div>
      <NumberRow config={config} path="gate.match_threshold" value={gate.match_threshold} title="Passing score" options={[60, 65, 70, 75, 80]} min={0} max={100} text={andUp} />
      <SwitchRow config={config} path="gate.drop_high_ghost_risk" value={gate.drop_high_ghost_risk} title="Leave out likely ghost jobs" />
    </div>
  )
}

export function DraftPane({ config, settings: { gate } }: Props) {
  return <NumberRow config={config} path="gate.max_drafts_per_run" value={gate.max_drafts_per_run} title="CVs per run" options={[5, 10, 15, 20, 30]} min={0} max={200} text={upTo} />
}

export function ApprovePane({ config, settings: { submit }, overview, onReview }: Props & { overview: Overview | null; onReview: () => void }) {
  const drafts = waiting('approve', overview)
  return (
    <div>
      <NumberRow
        config={config}
        path="submit.auto_min_score"
        value={submit.auto_min_score}
        title="Approve from score"
        hint={submit.auto_submit && 'Apply sends from this score too'}
        options={HIGH_SCORES}
        min={0}
        max={100}
        text={andUp}
      />
      {drafts.count > 0 && (
        <Row title={drafts.text}>
          <Button variant="outline" className="w-full" onClick={onReview}>
            Review them
          </Button>
        </Row>
      )}
    </div>
  )
}

export function CoverPane({ config, settings: { draft } }: Props) {
  return <SwitchRow config={config} path="draft.cover_on_ready" value={draft.cover_on_ready} title="Write it when a CV is approved" />
}

interface ApplyProps extends Props {
  choice: RunChoice
  onChoice: (change: Partial<RunChoice>) => void
  onScore: () => void // where the score is set
}

export function ApplyPane({ config, settings: { submit }, choice, onChoice, onScore }: ApplyProps) {
  return (
    <div>
      <Row title="Dry run" help="Fill in the forms and send nothing. This is for runs you start here; the daily run never applies.">
        <Switch checked={choice.dryRun} onCheckedChange={(dryRun) => onChoice({ dryRun })} aria-label="Dry run" />
      </Row>
      <SwitchRow config={config} path="submit.auto_submit" value={submit.auto_submit} title="Send without asking" hint={submit.auto_submit && choice.dryRun && 'Not in a dry run'} />
      {submit.auto_submit && (
        <Row title="Send from score" hint="The score Approve CV uses">
          <Button variant="link" className="px-0" onClick={onScore}>
            {andUp(submit.auto_min_score)}
          </Button>
        </Row>
      )}
      <NumberRow config={config} path="submit.max_per_run" value={submit.max_per_run} title="Applications per run" options={[1, 3, 5, 10, 20]} min={1} max={50} text={upTo} />
    </div>
  )
}

export function TrackPane({ config, settings: { track } }: Props) {
  return (
    <div>
      <NumberRow config={config} path="track.follow_up_days" value={track.follow_up_days} title="Remind me to follow up after" options={[7, 10, 14, 21]} min={1} max={180} text={days} />
      <NumberRow config={config} path="track.ghost_days" value={track.ghost_days} title="No reply after" options={[14, 21, 30, 45]} min={1} max={365} text={days} />
    </div>
  )
}

export function ModelsPane({ config, settings: { providers } }: Props) {
  return (
    <Row title="Use" help={config.help('settings.providers.default')} errors={config.problemsAt('providers.default')}>
      <Pick
        label="Use"
        value={providers.default}
        options={[
          ['claude', 'Claude'],
          ['codex', 'Codex'],
        ]}
        onChange={(v) => void config.save('settings.yaml', 'providers.default', v)}
      />
    </Row>
  )
}
