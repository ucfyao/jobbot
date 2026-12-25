import { PencilIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { draftText } from '@/api/client'
import type { Overview, SettingsValues, SetupId, SetupItem } from '@/api/types'
import { FromCv } from '@/components/run/from-cv'
import { NumberPick, NumberRow, Pick, Row, SwitchRow, TagsRow } from '@/components/run/run-fields'
import { Help, Problems, TextField } from '@/components/settings/form-kit'
import { IconAction } from '@/components/settings/icon-action'
import { MarkdownFile } from '@/components/settings/markdown-file'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { Config } from '@/hooks/useConfig'
import { errorText, sentence } from '@/lib/format'
import { modelFor } from '@/lib/models'
import { MODEL_STAGES, type RunChoice } from '@/lib/steps'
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

/** How often a step may still call the model today: what stops it before its own number per run does. */
export function Calls({ stage, settings, overview, perRun = 0, text, onModels }: { stage: string; settings: SettingsValues; overview: Overview | null; perRun?: number; text: string; onModels: () => void }) {
  const cap = settings.stages[stage]?.calls_a_day ?? null
  if (cap === null) return null
  const used = overview?.calls_today[stage] ?? 0
  return (
    <p className={cn('py-2 text-xs text-muted-foreground', perRun > cap && 'text-amber-700 dark:text-amber-400')}>
      {text}: up to {cap} a day{used > 0 && `, ${used} used today`}.{' '}
      <Button variant="link" className="h-auto p-0 text-xs underline" onClick={onModels}>
        Change
      </Button>
    </p>
  )
}

/** The one score from which a job needs no second look: approving its CV and sending it both use it. */
function FromScore({ config, submit, alsoFor }: { config: Config; submit: SettingsValues['submit']; alsoFor: string | false }) {
  return <NumberRow config={config} path="submit.auto_min_score" value={submit.auto_min_score} title="From score" explain hint={alsoFor && `The same score as in ${alsoFor}`} options={HIGH_SCORES} min={0} max={100} text={andUp} />
}

/** Something set up on the Settings page that this step uses. */
function Elsewhere({ title, item, done, todo, onSetup }: { title: string; item: SetupItem | undefined; done: string; todo: string; onSetup: (id: SetupId) => void }) {
  if (!item) return null
  return (
    <Row title={title} hint={item.done ? done : sentence(item.detail)}>
      <Button variant="outline" className="w-full" onClick={() => onSetup(item.id)}>
        {item.done ? 'Open' : todo}
      </Button>
    </Row>
  )
}

interface WritingProps {
  id: string // of what starts it while it is empty
  title: string
  file: 'preferences.md' | 'cv_template.md' | 'cover_template.md'
  help: string
  placeholder: string
  notes?: boolean
  config: Config
}

/** What the person tells the model in their own words, for one step. Unlike the settings around it, it has a Save button. */
function Writing({ config, title, help, placeholder, ...text }: WritingProps) {
  const [editing, setEditing] = useState(false)
  const [writing, setWriting] = useState(false)
  const [draft, setDraft] = useState<{ text: string } | null>(null)

  async function start() {
    if (text.file === 'cv_template.md') return // what to keep in a CV is the person's to say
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
            {text.file !== 'cv_template.md' && <FromCv config={config} label="Write it from your CV" of={title} busy={writing} onClick={() => void start()} />}
            <IconAction label="Edit" of={title} icon={<PencilIcon />} disabled={writing} onClick={() => setEditing(true)} />
          </div>
        )}
      </div>
      {/* While the AI writes, the text stays closed: what it sends would replace what is typed. */}
      <div inert={writing} aria-busy={writing} className={cn(writing && 'opacity-60')}>
        <MarkdownFile {...text} onSaved={config.reload} placeholder={writing ? 'Writing it from your CV…' : placeholder} draft={draft} label={title} editing={editing} onEditing={setEditing} className="mx-0 my-0 border-input" />
      </div>
    </section>
  )
}

interface CallsProps extends Props {
  overview: Overview | null
  onModels: () => void
}

export function ScorePane({ config, settings, overview, onModels }: CallsProps) {
  const { gate } = settings
  return (
    <div>
      <Writing
        id="run-wants"
        title="The work you want"
        file="preferences.md"
        help="The AI scores every job against this and your CV. Say what you want, and what a job must not have. Kept in preferences.md."
        placeholder="For example: mid-level data analyst in retail or health, Leeds or remote. No night shifts, no roles that need a security clearance."
        notes
        config={config}
      />
      <NumberRow config={config} path="gate.match_threshold" value={gate.match_threshold} title="Passing score" explain options={[60, 65, 70, 75, 80]} min={0} max={100} text={andUp} />
      <SwitchRow config={config} path="gate.drop_high_ghost_risk" value={gate.drop_high_ghost_risk} title="Leave out likely ghost jobs" explain />
      <Calls {...{ settings, overview, onModels }} stage="score" text="Jobs scored" />
    </div>
  )
}

export function DraftPane({ config, settings, overview, onModels }: CallsProps) {
  const { gate, draft, submit } = settings
  return (
    <div>
      <NumberRow config={config} path="gate.max_drafts_per_run" value={gate.max_drafts_per_run} title="CVs per run" options={[5, 10, 15, 20, 30]} min={0} max={200} text={upTo} />
      <Calls {...{ settings, overview, onModels }} stage="draft" perRun={gate.max_drafts_per_run} text="Calls to write CVs, retries included" />
      <Writing
        id="run-cv-style"
        title="Instructions for your CVs"
        file="cv_template.md"
        help="Followed for every new CV. They cannot add anything your own CV does not say. Kept in cv_template.md."
        placeholder="For example: always keep the hospital project, leave out jobs before 2015, British spelling."
        config={config}
      />
      <SwitchRow config={config} path="draft.add_skills" value={draft.add_skills} title="Add skills I could pick up" explain />
      <SwitchRow config={config} path="draft.skip_review" value={draft.skip_review} title="Skip my review for high scores" explain />
      {draft.skip_review && <FromScore config={config} submit={submit} alsoFor={submit.auto_submit && 'Apply'} />}
      <SwitchRow config={config} path="draft.cover_on_ready" value={draft.cover_on_ready} title="Write a cover letter once approved" explain />
      <Writing
        id="run-letter"
        title="Cover letter style"
        file="cover_template.md"
        help="Instructions for the AI, used for every new cover letter. Empty: it decides the structure. Kept in cover_template.md."
        placeholder="For example: three short paragraphs, plain tone, always mention that I can start in two weeks."
        config={config}
      />
    </div>
  )
}

interface SetupProps {
  setup: SetupItem[]
  onSetup: (id: SetupId) => void // to where it is set up
}

interface ApplyProps extends CallsProps, SetupProps {
  choice: RunChoice
  onChoice: (change: Partial<RunChoice>) => void
}

export function ApplyPane({ config, settings, overview, onModels, choice, onChoice, setup, onSetup }: ApplyProps) {
  const { submit, draft } = settings
  return (
    <div>
      <Row title="Dry run" help="Fill in the forms and send nothing. This is for runs you start here; the daily run never applies.">
        <Switch checked={choice.dryRun} onCheckedChange={(dryRun) => onChoice({ dryRun })} aria-label="Dry run" />
      </Row>
      <SwitchRow config={config} path="submit.auto_submit" value={submit.auto_submit} title="Send without asking" explain hint={submit.auto_submit && choice.dryRun && 'Not in a dry run'} />
      {submit.auto_submit && <FromScore config={config} submit={submit} alsoFor={draft.skip_review && 'Tailor CV'} />}
      <NumberRow config={config} path="submit.max_per_run" value={submit.max_per_run} title="Applications per run" options={[1, 3, 5, 10, 20]} min={1} max={50} text={upTo} />
      <Calls {...{ settings, overview, onModels }} stage="apply" perRun={submit.max_per_run} text="Forms on company sites" />
      <TagsRow config={config} path="submit.by_hand_sites" value={submit.by_hand_sites} title="Sites I apply on myself" explain placeholder="e.g. example-recruiter.com" />
      <Elsewhere title="Answers for forms" item={setup.find((i) => i.id === 'answers')} done="Used before a question is asked of you" todo="Add" onSetup={onSetup} />
      <Elsewhere title="LinkedIn" item={setup.find((i) => i.id === 'linkedin')} done="Signed in" todo="Sign in" onSetup={onSetup} />
    </div>
  )
}

export function TrackPane({ config, settings: { track }, setup, onSetup }: Props & SetupProps) {
  return (
    <div>
      <Elsewhere title="Gmail" item={setup.find((i) => i.id === 'gmail')} done="Connected: replies are read" todo="Connect" onSetup={onSetup} />
      <NumberRow config={config} path="track.follow_up_days" value={track.follow_up_days} title="Remind me to follow up after" options={[7, 10, 14, 21]} min={1} max={180} text={days} />
      <NumberRow config={config} path="track.ghost_days" value={track.ghost_days} title="No reply after" options={[14, 21, 30, 45]} min={1} max={365} text={days} />
    </div>
  )
}

const CLAUDE_MODELS = ['haiku', 'sonnet', 'opus']
const DEFAULT = '-default' // a select cannot hold an empty value

export function ModelsPane({ config, settings: { providers, stages }, overview }: Props & { overview: Overview | null }) {
  return (
    <div>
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
      <div className="mt-3 grid grid-cols-2 items-center gap-x-3 gap-y-2 text-sm sm:grid-cols-[minmax(0,1fr)_9rem_9rem]">
        <span className="max-sm:hidden" />
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Model <Help of="Model" text={config.help('settings.stages.model')} />
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Calls a day <Help of="Calls a day" text={config.help('settings.stages.calls_a_day')} />
        </span>
        {MODEL_STAGES.map(({ id, title }) => {
          const stage = stages[id]
          if (!stage) return null
          const provider = stage.provider ?? providers.default
          const model = modelFor(provider, stage.model)
          const used = overview?.calls_today[id] ?? 0
          const save = (value: string) => config.save('settings.yaml', `stages.${id}.model`, value || null)
          return (
            <div key={id} role="group" aria-label={title} className="contents">
              <div className="min-w-0 max-sm:col-span-2 max-sm:mt-2">
                {title}
                {used > 0 && <div className="text-xs text-muted-foreground">{used} used today</div>}
                <Problems errors={config.problemsAt(`stages.${id}`)} />
              </div>
              {provider === 'claude' ? (
                <Pick
                  label={`Model: ${title}`}
                  value={model || DEFAULT}
                  options={[[DEFAULT, 'Default'], ...[...new Set([...CLAUDE_MODELS, ...(model ? [model] : [])])].map((name): [string, string] => [name, name.replace(/^./, (c) => c.toUpperCase())])]}
                  onChange={(v) => void save(v === DEFAULT ? '' : v)}
                />
              ) : (
                <TextField id={`model-${id}`} label={`Model: ${title}`} placeholder="Default" quiet={false} value={model} onSave={save} />
              )}
              <NumberPick label={`Calls a day: ${title}`} value={stage.calls_a_day ?? 0} options={[0, 10, 20, 50, 100, 200]} min={0} max={1000} text={(n) => (n === 0 ? 'Off' : String(n))} onChange={(n) => void config.save('settings.yaml', `stages.${id}.calls_a_day`, n)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
