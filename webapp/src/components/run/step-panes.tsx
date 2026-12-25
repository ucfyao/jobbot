import { Loader2Icon, PencilIcon, SparklesIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { draftText } from '@/api/client'
import type { Overview, SettingsValues } from '@/api/types'
import { NumberRow, Pick, Row, SwitchRow } from '@/components/run/run-fields'
import { Help } from '@/components/settings/form-kit'
import { IconAction } from '@/components/settings/icon-action'
import { MarkdownFile } from '@/components/settings/markdown-file'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { Config } from '@/hooks/useConfig'
import { errorText } from '@/lib/format'
import { type RunChoice, waiting } from '@/lib/steps'
import { cn } from '@/lib/utils'

// What people change here often. Every other setting of a step is a click away, as text with its explanation.

interface Props {
  config: Config
  settings: SettingsValues
}

const HIGH_SCORES = [75, 80, 85, 90, 95]
const andUp = (n: number) => `${n} and up`
const upTo = (n: number) => `Up to ${n}`
const days = (n: number) => `${n} days`

interface WritingProps {
  id: string // of what starts it while it is empty
  title: string
  file: 'preferences.md' | 'cover_template.md'
  help: string
  placeholder: string
  notes?: boolean
  cannotWrite?: string // why the AI cannot draft it yet
  onSaved: () => void
}

/** The drafts are written from it. */
const needsCv = (config: Config) => (config.view?.files.some((f) => f.name.startsWith('masters/') && f.exists) ? undefined : 'Add your CV in Settings first')

/** What the person tells the model in their own words, for one step. Unlike the settings around it, it has a Save button. */
function Writing({ title, help, cannotWrite, placeholder, ...text }: WritingProps) {
  const [editing, setEditing] = useState(false)
  const [writing, setWriting] = useState(false)
  const [draft, setDraft] = useState<{ text: string } | null>(null)

  async function start() {
    if (writing) return
    if (cannotWrite) return void toast.info(cannotWrite)
    setWriting(true)
    try {
      setDraft(await draftText(text.file))
      setEditing(true)
    } catch (error) {
      toast.error('Nothing was written', { description: errorText(error) })
    } finally {
      setWriting(false)
    }
  }

  return (
    <section aria-label={title} className="mb-3">
      <div className="flex min-h-8 items-center gap-1.5 text-sm">
        {title}
        <Help of={title} text={help} />
        {!editing && (
          <div className="ml-auto flex items-center">
            <IconAction
              label={writing ? 'Writing…' : (cannotWrite ?? 'Write it from your CV')}
              of={title}
              icon={writing ? <Loader2Icon className="animate-spin motion-reduce:animate-none" /> : <SparklesIcon />}
              aria-disabled={writing || cannotWrite !== undefined}
              className="aria-disabled:cursor-default aria-disabled:opacity-50"
              onClick={() => void start()}
            />
            <IconAction label="Edit" of={title} icon={<PencilIcon />} disabled={writing} onClick={() => setEditing(true)} />
          </div>
        )}
      </div>
      {/* While the AI writes, the text stays closed: what it sends would replace what is typed. */}
      <div inert={writing} aria-busy={writing} className={cn(writing && 'opacity-60')}>
        <MarkdownFile {...text} placeholder={writing ? 'Writing it from your CV…' : placeholder} draft={draft} label={title} editing={editing} onEditing={setEditing} className="mx-0 my-0 border-input" />
      </div>
    </section>
  )
}

export function ScorePane({ config, settings: { gate } }: Props) {
  return (
    <div>
      <Writing
        id="run-wants"
        title="The work you want"
        file="preferences.md"
        help="The AI scores every job against this and your CV. Say what you want, and what a job must not have. Kept in preferences.md."
        placeholder="For example: mid-level data analyst in retail or health, Leeds or remote. No night shifts, no roles that need a security clearance."
        notes
        cannotWrite={needsCv(config)}
        onSaved={config.reload}
      />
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
  return (
    <div>
      <Writing
        id="run-letter"
        title="Cover letter style"
        file="cover_template.md"
        help="Instructions for the AI, used for every new cover letter. Empty: it decides the structure. Kept in cover_template.md."
        placeholder="For example: three short paragraphs, plain tone, always mention that I can start in two weeks."
        cannotWrite={needsCv(config)}
        onSaved={config.reload}
      />
      <SwitchRow config={config} path="draft.cover_on_ready" value={draft.cover_on_ready} title="Write it when a CV is approved" />
    </div>
  )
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
