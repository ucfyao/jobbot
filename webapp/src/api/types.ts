// Mirrors src/jobbot/server/contracts.py.

export type Status =
  | 'discovered'
  | 'scored'
  | 'gated_out'
  | 'drafted'
  | 'ready'
  | 'submitted'
  | 'skipped'
  | 'replied'
  | 'interview'
  | 'rejected'
  | 'offer'
  | 'ghosted'

export const STATUSES: Status[] = [
  'discovered',
  'scored',
  'gated_out',
  'drafted',
  'ready',
  'submitted',
  'replied',
  'interview',
  'offer',
  'rejected',
  'ghosted',
  'skipped',
]

export type Outcome = 'submitted' | 'replied' | 'interview' | 'rejected' | 'offer'
export type Sort = 'updated' | 'discovered' | 'score' | 'company' | 'progress'

export interface JobSummary {
  application_id: number
  job_id: number
  company: string
  title: string
  location: string
  platform: string
  ats: string
  status: Status
  score: number | null
  ghost_risk: string | null
  risk_flags: string[]
  url: string
  apply_url: string | null
  closed: boolean
  discovered_at: string
  updated_at: string
  waiting_for: string[] // stages that would take it now
  last_note: string | null // the newest thing the person wrote about it
  salary: string | null
  posted_at: string | null
  reasons: string[] // of the score
  submitted_at: string | null
  round: string | null // the interview round
  confirmed: boolean // sent, and that was confirmed (a page, an email or the person)
  filling: boolean // jobbot has its form open: nothing can be changed until it is done
  stuck: string | null // ready, and jobbot could not fill its form last time: why
  moves: Status[] // where the person may move it now: the server's rules
  decisions: ReviewDecision[] // the person's decisions open to it now (state.DECISIONS)
}

/** What the page shows for each status: the server's words and lists (domain/state.py). */
export interface StatesView {
  words: Record<Status, string>
  lists: Record<'new' | 'applying' | 'applied', Status[]>
  rounds: Record<string, string> // interview rounds by id, in order
}

export interface JobPage {
  items: JobSummary[]
  total: number
  page: number
  page_size: number
}

export type Lane = 'applied' | 'replied' | 'screening' | 'assessment' | 'interviews' | 'final' | 'offer' | 'closed'

export interface BoardCard {
  application_id: number
  status: Status
  company: string
  title: string
  location: string | null
  days: number | null // since it was sent
  last_note: string | null
  moves: Lane[] // lanes it may go to
}

export interface InterviewBoard {
  lanes: { id: Lane; title: string; cards: BoardCard[] }[]
}

export interface Note {
  id: number
  application_id: number
  text: string
  created_at: string
}

export interface Event {
  id: number
  application_id: number
  from_status: Status | null
  to_status: Status
  actor: 'system' | 'human' | 'agent'
  note: string
  created_at: string
}

export interface GivenAnswer {
  question: string
  answer: string
  source: string // rule (answers.yaml) | config (profile) | agent, model (worth checking) | cover | human
}

// One go at an application form: a dry run, a send, or where it stopped.
export interface ApplyTry {
  id: number
  created_at: string | null
  applier: string
  result: string // dry_run | declined | submitted | unconfirmed | blocked | failed | skipped
  notes: string // the applier's own notes on a filled form, or why it stopped
  steps: number
  has_screenshot: boolean
  answers: GivenAnswer[]
}

/** The posting read for the person: what the job is, and how it meets their CV. */
export interface Brief {
  what: string
  facts: string[] // a few words each, beside the place and the pay
  fits: string[]
  unsure: string[]
  against: string[]
}

export interface JobDetail extends JobSummary {
  brief?: Brief | null
  description: string
  enriched: boolean // jobbot has tried to read the posting
  master: string
  has_cv: boolean
  has_cover: boolean
  cover_text: string | null
  cv_text: string | null // what the CV PDF is printed from, as Markdown
  outcome: string | null
  undo: Status | null // where taking back its latest change leads, when it can be taken back
  can_edit: boolean // its CV and letter
  can_redraft: boolean
  events: Event[]
  notes: Note[] // newest first
  masters: string[] // master CVs a redraft can start from
  tries: ApplyTry[] // goes at the application form, newest first
}

export type Program = 'claude' | 'codex'

/** A program at its subscription limit. */
export interface Stopped {
  program: Program
  until: string
}

export interface Overview {
  by_status: Partial<Record<Status, number>>
  calls_today: Record<string, number>
  caps: Record<string, number>
  stopped: Stopped[]
  waiting: Record<string, number> // applications waiting for each stage
}

// ready: Apply; draft: Back to Matched; rescue: Apply anyway; not_sent: It was not sent (state.DECISIONS)
export type ReviewDecision = 'ready' | 'skip' | 'draft' | 'rescue' | 'not_sent'

export interface Moved {
  application_id: number
  status: Status | null
  error: string | null
}

export interface Decision {
  id: number
  kind: 'send' | 'manual' | 'signin'
  summary: string
  fields: Record<string, string>
  sources: Record<string, string> // by question, as in GivenAnswer
  has_screenshot: boolean
  question: string
}

export type Answer = 'send' | 'decline' | 'continue' | 'later' | 'skip'

export type EventResult = 'ok' | 'skip' | 'warn' | 'error' | 'busy' | 'info'

export interface RunEvent {
  at: string
  stage: string
  kind: 'start' | 'item' | 'end'
  result: EventResult
  text: string
  application_id: number | null
  label: string
}

export interface StageProgress {
  stage: string
  state: 'running' | 'done' | 'failed'
  done: number
  total: number | null
  summary: string
  errors: string[]
  seconds: number
}

export type RunOutcome = 'ok' | 'error' | 'stopped' | 'running' | 'interrupted'

export interface RunSummary {
  id: number
  kind: string
  label: string
  trigger: 'dashboard' | 'cli' | 'schedule'
  started_at: string
  finished_at: string | null
  outcome: RunOutcome
  summary: string
  error: string | null
  stages: StageProgress[]
}

export interface RunDetail extends RunSummary {
  events: RunEvent[]
}

export interface TaskState {
  kind: 'run' | 'apply' | 'login' | 'mail'
  label: string
  running: boolean
  stopping: boolean // a stop was asked for; it ends as soon as it can
  error: string | null
  decisions: Decision[]
  started_at: string
  finished_at: string | null
  run_id: number | null
  summary: string
  stages: StageProgress[]
  events: RunEvent[]
  current: RunEvent | null
}

export interface StatsReason {
  text: string
  count: number
  waiting: boolean // still in progress, not lost
}

export interface FunnelStep {
  key: 'found' | 'passed' | 'drafted' | 'approved' | 'sent' | 'answered' | 'interview' | 'offer'
  label: string
  count: number
  reasons: StatsReason[] // why applications at the step before stopped there; top 3, then "other"
}

export interface WeekCount {
  week: string // the Monday the ISO week starts
  found: number
  drafted: number
  sent: number
  answered: number
}

export interface BreakdownRow {
  key: string
  found: number
  passed: number
  sent: number
  answered: number
  interviews: number
}

export type Dimension = 'source' | 'ats' | 'score' | 'master' | 'location' | 'work_mode' | 'query'

export interface StatsView {
  days: number | null // jobs found in the last N days; null for all time
  funnel: FunnelStep[]
  weekly: WeekCount[] // the last 12 ISO weeks, oldest first; ignores the range
  by: Record<Dimension, BreakdownRow[]>
}

export interface JobQuery {
  status: Status[]
  platform: string[]
  min_score: number | null
  q: string
  sort: Sort
  page: number
  page_size: number
}

// ── Settings (server/config.py) ──────────────────────────────────────────────

export interface ConfigFileInfo {
  name: string // e.g. "settings.yaml", "masters/java.md"
  kind: 'yaml' | 'markdown'
  exists: boolean
}

export interface Where {
  country: string
  region: string
  city: string
}

/** One search; a place it names itself replaces that part of the usual one. */
export interface SearchQuery extends Where {
  keywords: string
  remote_ok: boolean
  enabled: boolean
  master: string // the master CV its jobs are scored with; '' is the default one
}

export interface SettingsValues {
  search: Where & {
    sites: string[] // linkedin, indeed
    queries: SearchQuery[]
    max_age_days: number
    max_per_query: number
    exclude_titles: string[]
    exclude_companies: string[]
    exclude_description_terms: string[]
    keep_places: string[] // empty: the places searched
    drop_places: string[]
  }
  gate: { match_threshold: number; max_drafts_per_run: number; drop_high_ghost_risk: boolean }
  draft: { validation_mode: 'strict' | 'normal' | 'lenient'; max_retries: number; skip_review: boolean; add_skills: boolean; cover_on_ready: boolean; paper: 'auto' | 'A4' | 'Letter' }
  providers: {
    default: Program
    claude_bin: string | null
    codex_bin: string | null
    timeout_s: number
  }
  stages: Record<string, { provider: Program | null; model: string | null; calls_a_day: number | null }>
  submit: { auto_submit: boolean; auto_min_score: number; max_per_run: number; agent_max_steps: number; by_hand_sites: string[] }
  track: { follow_up_days: number; ghost_days: number }
  mail: { search_days: number; max_messages: number; auto_confidence: number }
  notify: { brief_path: string | null; macos: boolean; command: string | null }
}

export interface Board {
  slug: string
  name: string
}

export interface EmployersValues {
  greenhouse: Board[]
  lever: Board[]
  ashby: Board[]
  workday: { name: string; tenant: string; site: string; host: string }[]
  career_pages: { name: string; url: string }[]
}

export interface ProfileValues {
  first_name: string
  last_name: string
  email: string
  phone_country_code: string
  phone: string
  linkedin_url: string
  github_url: string
  website_url: string
  work_rights: string
  needs_sponsorship: string // "yes" or "no"
  notice_period: string
  street: string
  city: string
  region: string
  postal_code: string
  country: string
}

export interface ConfigView {
  files: ConfigFileInfo[]
  settings: SettingsValues | null
  employers: EmployersValues | null
  profile: ProfileValues | null
  answers: AnswersValues | null
  indeed_available: boolean | null // null: no country set yet
  problems: string[]
  help: Record<string, string> // what each setting is for: "settings.gate.match_threshold"
  recommended_models: Record<string, string> // by stage: what Claude uses when none is set
}

/** What the model calls used (GET /api/usage). */
export interface UsageView {
  programs: ProgramUsage[]
  calls_today: Record<string, number> // by stage
  days: { day: string; calls: Partial<Record<Program, number>>; tokens: Partial<Record<Program, number>> }[] // the last 14, today last; empty before the first call
  recent: ModelCall[] // newest first
}

export interface ProgramUsage {
  id: Program
  installed: boolean
  windows: { minutes: number; used_percent: number | null; resets_at: string | null }[] // null: it has reset since it was read
  read_at: string | null
  stopped_until: string | null
}

export interface ModelCall {
  id: number
  at: string
  stage: string
  provider: Program
  model: string | null
  outcome: 'ok' | 'error' | 'limit'
  input_tokens: number | null
  output_tokens: number | null
  seconds: number
  error: string
}

export interface ConfigText {
  name: string
  kind: 'yaml' | 'markdown'
  text: string
  problems: FieldProblem[] // why it does not load, if it does not
}

/** What a CV says (POST /api/cv/import); nothing is saved yet. */
export interface CvImported {
  name: string // a free name among the master CVs
  contact: Partial<ProfileValues>
  markdown: string
}

/** A draft of one of the person's texts (POST /api/config/draft); nothing is saved yet. */
export interface TextDraft {
  text: string
}

/** A search the person may add (POST /api/searches/suggest); nothing is saved yet. */
export interface SearchSuggestion {
  title: string
  cv: string // the CV that fits it best; '' when none was named
}

export interface ConfigSaved {
  name: string
  warnings: string[]
}

/** What a sensitive change does, for the person to say yes to first. */
export interface Ask {
  title: string
  text: string
  action: string // the button that goes ahead
}

export interface FieldProblem {
  loc: string
  message: string
  line: number | null
}

export type FormFile = 'settings.yaml' | 'employers.yaml' | 'profile.yaml' | 'answers.yaml'

export interface AnswerRule {
  match: string[]
  answer: string // empty: off, the form asks the person
}

export interface AnswersValues {
  answers: AnswerRule[]
  account_password: string
}

// ── Adding a job, sign-ins, schedule ─────────────────────────────────────────

export interface AddJob {
  url: string
  text: string
  title: string
  company: string
  location: string
}

export interface Added {
  application_id: number | null
  created: boolean
  title: string
  company: string
  note: string // a job already known: where it stands
}

export interface Account {
  platform: string
  saved: boolean
  saved_at: string | null
  expires_at: string | null
}

export interface ScheduleView {
  supported: boolean
  installed: boolean
  at: string | null
  stages: string[]
  state: string
  last_exit: string
  logs: string
  guarded: string[]
  python: string
  by_hand: string | null // off macOS: what to run once (a crontab line, or a PowerShell command)
  by_hand_how: string | null
  default_stages: string[]
}

// ── Setup checklist ──────────────────────────────────────────────────────────

export type SetupId =
  | 'profile'
  | 'masters'
  | 'preferences'
  | 'searches'
  | 'first_run'
  | 'linkedin'
  | 'gmail'
  | 'schedule'
  | 'answers'

export interface SetupItem {
  id: SetupId
  done: boolean
  optional: boolean
  detail: string
}

/** A fact a step needs that is not filled in yet. */
export interface MissingItem {
  stage: string
  key: string
  what: string
  label: string
  where: string
  why: string
}

export interface SetupView {
  errors: string[]
  items: SetupItem[]
  missing: MissingItem[]
  stage_needs: Record<string, string[]> // step -> the facts it needs (MissingItem keys)
}

// ── Gmail tracking (mail/) ───────────────────────────────────────────────────

export type MailStage = 'applied' | 'replied' | 'interview' | 'offer' | 'rejected' | 'no_change'

export interface MailAccount {
  client: boolean
  connected: boolean
  email: string
}

export interface MailItem {
  id: number
  sender: string
  subject: string
  snippet: string
  received_at: string
  stage: MailStage
  confidence: number
  reason: string
  state: 'changed' | 'matched' | 'pending' | 'ignored' | 'dismissed' | 'undone'
  application_id: number | null
  company: string | null
  title: string | null
}

export interface MailView {
  account: MailAccount
  pending: MailItem[]
  recent: MailItem[]
}
