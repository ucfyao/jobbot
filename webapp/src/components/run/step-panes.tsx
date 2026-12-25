import { MailSearchIcon, PencilIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { draftText } from '@/api/client'
import type { SettingsValues, SetupId, SetupItem, UsageView } from '@/api/types'
import { CallRows } from '@/components/models/model-rows'
import { FromCv } from '@/components/run/from-cv'
import { ButtonRow, NumberRow, Row, SwitchRow, TagsRow } from '@/components/run/run-fields'
import { SitePassword } from '@/components/run/site-password'
import { Help } from '@/components/settings/form-kit'
import { IconAction } from '@/components/settings/icon-action'
import { MarkdownFile } from '@/components/settings/markdown-file'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import type { Config } from '@/hooks/useConfig'
import { errorText, sentence } from '@/lib/format'
import { type RunChoice, titleOf } from '@/lib/steps'
import { cn } from '@/lib/utils'

// What people change here often. Every other setting of a step is a click away, as text with its explanation.

interface Props {
  config: Config
  settings: SettingsValues
  usage: UsageView | null
}

const HIGH_SCORES = [75, 80, 85, 90, 95]
const andUp = (n: number) => `${n} and up`
const upTo = (n: number) => `Up to ${n}`
const days = (n: number) => `${n} days`

/** Beside a number per run that the calls a day do not allow. */
function capHint(settings: SettingsValues, call: string, perRun: number) {
  const cap = settings.models[call]?.calls_a_day ?? null
  if (cap === null || perRun <= cap) return undefined
  return <span className="text-amber-700 dark:text-amber-400">{cap === 0 ? 'Its calls are off' : `Only ${cap} calls a day`}</span>
}

/** The one score from which a job needs no second look: approving its CV and sending it both use it. */
function FromScore({ config, submit, alsoFor }: { config: Config; submit: SettingsValues['submit']; alsoFor: string | false }) {
  return <NumberRow config={config} path="submit.auto_min_score" value={submit.auto_min_score} title="From score" explain hint={alsoFor && `The same score as in ${alsoFor}`} options={HIGH_SCORES} min={0} max={100} text={andUp} />
}

/** Something set up on the Settings page that this step uses. */
function Elsewhere({ title, item, done, todo, onSetup }: { title: string; item: SetupItem | undefined; done: string; todo: string; onSetup: (id: SetupId) => void }) {
  if (!item) return null
  return <ButtonRow title={title} status={item.done ? done : sentence(item.detail)} action={item.done ? 'Open' : todo} onClick={() => onSetup(item.id)} />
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
    <section aria-label={title} className="py-1.5">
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

export function ScorePane({ config, settings, usage }: Props) {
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
      <CallRows title="Model" calls={['score_jobs']} config={config} usage={usage} />
    </div>
  )
}

export function DraftPane({ config, settings, usage }: Props) {
  const { gate, draft, submit } = settings
  return (
    <div>
      <NumberRow config={config} path="gate.max_drafts_per_run" value={gate.max_drafts_per_run} title="CVs per run" hint={capHint(settings, 'write_cvs', gate.max_drafts_per_run)} options={[5, 10, 15, 20, 30]} min={0} max={200} text={upTo} />
      <SwitchRow config={config} path="draft.add_skills" value={draft.add_skills} title="Add skills I could pick up" explain />
      <SwitchRow config={config} path="draft.skip_review" value={draft.skip_review} title="Skip my review for high scores" explain />
      {draft.skip_review && <FromScore config={config} submit={submit} alsoFor={submit.auto_submit && 'Apply'} />}
      <Writing
        id="run-cv-style"
        title="Instructions for your CVs"
        file="cv_template.md"
        help="Followed for every new CV. They cannot add anything your own CV does not say. Kept in cv_template.md."
        placeholder="For example: always keep the hospital project, leave out jobs before 2015, British spelling."
        config={config}
      />
      <CallRows calls={['write_cvs', 'check_cvs']} config={config} usage={usage} />
      <SwitchRow config={config} path="draft.cover_on_ready" value={draft.cover_on_ready} title="Write a cover letter once approved" explain />
      <Writing
        id="run-letter"
        title="Cover letter style"
        file="cover_template.md"
        help="Instructions for the AI, used for every new cover letter. Empty: it decides the structure. Kept in cover_template.md."
        placeholder="For example: three short paragraphs, plain tone, always mention that I can start in two weeks."
        config={config}
      />
      <CallRows calls={['write_cover_letters']} config={config} usage={usage} />
    </div>
  )
}

interface SetupProps {
  setup: SetupItem[]
  onSetup: (id: SetupId) => void // to where it is set up
}

interface ApplyProps extends Props, SetupProps {
  choice: RunChoice
  onChoice: (change: Partial<RunChoice>) => void
}

export function ApplyPane({ config, settings, usage, choice, onChoice, setup, onSetup }: ApplyProps) {
  const { submit, draft } = settings
  return (
    <div>
      <Row title="Dry run" help="Fill in the forms and send nothing. This is for runs you start here; the daily run never applies." layout="switch">
        <Switch checked={choice.dryRun} onCheckedChange={(dryRun) => onChoice({ dryRun })} aria-label="Dry run" />
      </Row>
      <SwitchRow config={config} path="submit.auto_submit" value={submit.auto_submit} title="Send without asking" explain hint={submit.auto_submit && choice.dryRun && 'Not in a dry run'} />
      {submit.auto_submit && <FromScore config={config} submit={submit} alsoFor={draft.skip_review && titleOf('write_cvs')} />}
      <NumberRow config={config} path="submit.max_per_run" value={submit.max_per_run} title="Applications per run" hint={capHint(settings, 'fill_in_forms', submit.max_per_run)} options={[1, 3, 5, 10, 20]} min={1} max={50} text={upTo} />
      <TagsRow config={config} path="submit.by_hand_sites" value={submit.by_hand_sites} title="Sites I apply on myself" explain placeholder="e.g. example-recruiter.com" />
      <Elsewhere title="LinkedIn" item={setup.find((i) => i.id === 'linkedin')} done="Signed in" todo="Sign in" onSetup={onSetup} />
      <SitePassword config={config} />
      <Elsewhere title="Answers for forms" item={setup.find((i) => i.id === 'answers')} done="Used before a question is asked of you" todo="Add" onSetup={onSetup} />
      <CallRows calls={['fill_in_forms', 'answer_questions']} config={config} usage={usage} />
    </div>
  )
}

interface TrackProps extends Props, SetupProps {
  onCheck?: () => void // left out while a run cannot start
}

export function TrackPane({ config, settings: { track }, usage, setup, onSetup, onCheck }: TrackProps) {
  return (
    <div>
      <Button className="mb-1.5 w-full" disabled={!onCheck} onClick={onCheck}>
        <MailSearchIcon /> Check now
      </Button>
      <Elsewhere title="Gmail" item={setup.find((i) => i.id === 'gmail')} done="Connected: replies are read" todo="Connect" onSetup={onSetup} />
      <NumberRow config={config} path="track.follow_up_days" value={track.follow_up_days} title="Remind me to follow up after" options={[7, 10, 14, 21]} min={1} max={180} text={days} />
      <NumberRow config={config} path="track.ghost_days" value={track.ghost_days} title="Mark as no reply after" options={[14, 21, 30, 45]} min={1} max={365} text={days} />
      <CallRows title="Model" calls={['read_replies']} config={config} usage={usage} />
    </div>
  )
}
