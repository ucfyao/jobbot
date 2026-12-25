import { useEffect, useRef, useState } from 'react'
import type { ConfigView, CvImported, FormFile, MissingItem, ProfileValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Config } from '@/hooks/useConfig'
import { BLOCK_OF } from '@/lib/config-files'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { joinPhone, type Phone, splitPhone } from '@/lib/phone'
import { show } from '@/lib/show'
import { useUnsaved } from '@/lib/unsaved'
import { FileSection } from './as-text'
import { YourCv } from './cv-list'
import { FixedAnswers } from './fixed-answers'
import { Group, QUIET, Row, TextField } from './form-kit'
import { TextBlock } from './text-block'

type TextKey = Exclude<keyof ProfileValues, 'phone' | 'phone_country_code' | 'needs_sponsorship'>

interface Detail {
  key: TextKey
  label: string
  placeholder?: string
  type?: 'email' | 'url'
  autoComplete?: string
  long?: boolean
  looksRight?: RegExp // what a filled-in value should look like; `hint` says so when it does not
  hint?: string
}

const NAME: Detail[] = [
  { key: 'first_name', label: 'First name', autoComplete: 'given-name' },
  { key: 'last_name', label: 'Last name', autoComplete: 'family-name' },
  { key: 'email', label: 'Email', placeholder: 'you@example.com', type: 'email', autoComplete: 'email', looksRight: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, hint: 'This does not look like an email address.' },
]
const LINKS: Detail[] = [
  { key: 'location', label: 'Location', placeholder: 'Where you live' },
  { key: 'linkedin_url', label: 'LinkedIn', placeholder: 'linkedin.com/in/…', type: 'url', looksRight: /^(https?:\/\/)?([\w-]+\.)?linkedin\.com\/\S+$/i, hint: 'This does not look like a LinkedIn address.' },
  { key: 'github_url', label: 'GitHub', placeholder: 'github.com/…', type: 'url', looksRight: /^(https?:\/\/)?(www\.)?github\.com\/\S+$/i, hint: 'This does not look like a GitHub address.' },
  { key: 'website_url', label: 'Website', placeholder: 'https://…', type: 'url', autoComplete: 'url', looksRight: /^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i, hint: 'This does not look like a web address.' },
]
const CONTACT = [...NAME, ...LINKS]
const RIGHTS: Detail = { key: 'work_rights', label: 'Work rights', placeholder: 'Citizen, or a visa with its type and end date', long: true }
const NOTICE: Detail = { key: 'notice_period', label: 'Notice period', placeholder: 'e.g. 2 weeks', long: true }
const ADDRESS: Detail[] = [
  { key: 'street', label: 'Street', autoComplete: 'street-address' },
  { key: 'city', label: 'City', autoComplete: 'address-level2' },
  { key: 'region', label: 'State or region', autoComplete: 'address-level1' },
  { key: 'postal_code', label: 'Postal code', autoComplete: 'postal-code' },
  { key: 'country', label: 'Country', autoComplete: 'country-name' },
]

// Where each fact a run needs (facts/readiness.py) is filled in on this page.
const FIELD_OF: Record<string, string> = {
  name: 'p-first_name',
  email: 'p-email',
  phone: 'p-phone',
  location: 'p-location',
  work_rights: 'p-work_rights',
  sponsorship: 'p-sponsorship',
  masters: 'your-cv',
  preferences: 'p-wants',
}
export const fieldOf = (key: string): string | undefined => FIELD_OF[key]

/** Whether a CV says the same as the page, written another way ("Leeds" for "Leeds, UK", an address without https). */
function sameDetail(key: string, now: string, given: string): boolean {
  const plain = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
  return plain(now) === plain(given) || (key === 'location' && plain(now).startsWith(`${plain(given)},`))
}

/** What a CV would change in the details. */
interface Found {
  label: string
  now: string
  given: string
  values: Partial<ProfileValues>
}

function whatIsNew(profile: ProfileValues, contact: CvImported['contact'], replaced: boolean): Found[] {
  const found: Found[] = []
  for (const { key, label } of CONTACT) {
    const given = contact[key]
    const now = profile[key]
    // A new CV fills in what is empty; one that replaces another also changes what it says differently.
    if (given && (!now.trim() || (replaced && !sameDetail(key, now, given)))) found.push({ label, now, given, values: { [key]: given } })
  }
  // A number and its code belong together.
  const { phone = '', phone_country_code = '' } = contact
  const digits = (p: Phone) => joinPhone(p).replace(/\D/g, '')
  const given = { phone, phone_country_code }
  if (phone && (!digits(profile) || (replaced && !digits(profile).endsWith(digits(given))))) found.push({ label: 'Phone', now: joinPhone(profile), given: joinPhone(given), values: given })
  return found
}

interface Props {
  config: Config
  view: ConfigView
  missing: MissingItem[] // what a run needs and does not have yet
  at: { id: string } | null // the field or block to go to; a new object goes there again
  onRun: () => void // where the settings of a run have their forms
}

/** Everything jobbot knows about the person: a block per file, then the settings of a run in short. */
export function AboutYou({ config, view, missing, at, onRun }: Props) {
  const { profile, answers, settings, employers } = view
  const cvs = view.files.filter((f) => f.name.startsWith('masters/') && f.exists).map((f) => f.name)
  const [found, setFound] = useState<Found[]>([]) // from a CV just read, not saved yet
  const latest = useRef(profile) // reading a CV takes a while: compare with the details as they are when it is done
  latest.current = profile
  useUnsaved('the details from your CV', found.length > 0)

  useEffect(() => {
    if (at) show(at.id)
  }, [at])

  const block = (file: FormFile) => ({ id: BLOCK_OF[file], file, broken: view[VALUES[file]] === null, onSaved: config.reload })
  const needs = new Set(missing.map((item) => item.key))
  const inRun = (
    <Button variant="outline" size="sm" onClick={onRun}>
      Open Run…
    </Button>
  )
  const detail = (of: Detail, required = false) => <DetailRow key={of.key} config={config} value={profile?.[of.key] ?? ''} detail={of} required={required} />

  const searches = settings?.search.queries.filter((q) => q.enabled).length ?? 0
  const companies = employers ? Object.values(employers).reduce((n, list) => n + list.length, 0) : 0

  return (
    <div className="space-y-5">
      {missing.length > 0 && (
        <p className="text-sm">
          <span className="text-muted-foreground">Still needed: </span>
          {missing.map((item, i) => (
            <span key={item.key}>
              {i > 0 && ', '}
              <button type="button" className="cursor-pointer rounded-sm underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:py-2.5" onClick={() => (FIELD_OF[item.key] ? show(FIELD_OF[item.key]) : onRun())}>
                {item.label}
              </button>
            </span>
          ))}
        </p>
      )}

      <YourCv files={cvs} queries={settings?.search.queries ?? []} onSaved={config.reload} onContact={(contact, replaced) => latest.current && setFound(whatIsNew(latest.current, contact, replaced))} />

      <FileSection title="Your details" description="The header of every CV and cover letter, and the answers on forms." inside={(name) => DETAIL_NAMES.has(name)} {...block('profile.yaml')}>
        {found.length > 0 && (
          <div role="status" className="mb-3 rounded-lg bg-muted/60 p-3 text-sm">
            <p className="font-medium">Your CV says</p>
            <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
              {found.map(({ label, now, given }) => (
                <div key={label} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">
                    {given}
                    {now && <span className="text-muted-foreground"> (now {now})</span>}
                  </dd>
                </div>
              ))}
            </dl>
            <div className="mt-3 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setFound([])}>
                Leave as is
              </Button>
              <Button
                size="sm"
                onClick={async () => {
                  if (await config.saveAll('profile.yaml', Object.assign({}, ...found.map((f) => f.values)))) setFound([])
                }}
              >
                Save to your details
              </Button>
            </div>
          </div>
        )}
        {profile && (
          <div className="grid gap-x-10 sm:grid-cols-2">
            {NAME.map((of) => detail(of, needs.has(of.key === 'email' ? 'email' : 'name') && !profile[of.key].trim()))}
            <PhoneRow config={config} profile={profile} required={needs.has('phone')} />
            {LINKS.map((of) => detail(of, of.key === 'location' && needs.has('location')))}
            <Group title="Right to work" />
            <div className="sm:col-span-2">{detail(RIGHTS, needs.has('work_rights'))}</div>
            <Sponsorship config={config} value={profile.needs_sponsorship} required={needs.has('sponsorship')} />
            {detail(NOTICE)}
            <Group title="Address, for forms that ask" />
            {ADDRESS.map((of) => detail(of))}
            <CountryList />
          </div>
        )}
      </FileSection>

      <TextBlock
        id="p-wants"
        title="The work you want"
        file="preferences.md"
        description="Every posting is scored against this."
        placeholder="In plain words: the roles and seniority you want, your field and tools, where and how you work, and what a job must not have."
        notes
        onSaved={config.reload}
      />

      <FileSection title="Answers for forms" description="A question with no answer here is asked of you." inside={(name) => name === 'an answer' || name === PASSWORD} {...block('answers.yaml')}>
        {answers && <FixedAnswers config={config} answers={answers} />}
      </FileSection>

      <TextBlock
        id="p-letter"
        title="Cover letter style"
        file="cover_template.md"
        description="Every cover letter follows this. Empty: jobbot decides."
        placeholder="How your letters should read: their structure, length and tone, and how you sign off."
        example={letterExample([profile?.first_name, profile?.last_name].filter(Boolean).join(' '))}
        onSaved={config.reload}
      />

      <FileSection
        title="Search and run settings"
        description={
          settings
            ? [searches === 1 ? '1 search' : `${searches} searches`, settings.search.city || settings.search.region || settings.search.country, `passing score ${settings.gate.match_threshold}`, settings.submit.auto_submit ? `sends ${settings.submit.auto_min_score} and up by itself` : 'asks before sending']
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        action={inRun}
        {...block('settings.yaml')}
      />
      <FileSection title="Companies you follow" description={companies ? `${companies} ${companies === 1 ? 'company' : 'companies'}, searched directly` : 'None yet'} action={settings && inRun} {...block('employers.yaml')} />
    </div>
  )
}

const PASSWORD = 'Job site password'

const letterExample = (name: string) => `Dear Hiring Manager,

Paragraph 1: the role, and the one piece of your work closest to it.

Paragraph 2: two concrete results from your CV that match the job's main requirements.

Paragraph 3: why this company, in one or two specific sentences.

Kind regards,
${name || '<your name>'}
`
const DETAIL_NAMES = new Set([...CONTACT, RIGHTS, NOTICE, ...ADDRESS].map((of) => of.label).concat('Phone', 'the details from your CV'))

// Where the config view holds the values of each file.
const VALUES = { 'profile.yaml': 'profile', 'answers.yaml': 'answers', 'settings.yaml': 'settings', 'employers.yaml': 'employers' } as const

const Odd = ({ children }: { children: React.ReactNode }) => <span className="text-amber-700 dark:text-amber-400">{children}</span>

/** One detail. What it should look like is a hint only: it is saved all the same. */
function DetailRow({ config, value, detail: { key, label, looksRight, hint, ...input }, required }: { config: Config; value: string; detail: Detail; required: boolean }) {
  const errors = config.problemsAt(key)
  const odd = looksRight !== undefined && value.trim() !== '' && !looksRight.test(value.trim())
  return (
    <Row title={label} help={config.help(`profile.${key}`)} htmlFor={`p-${key}`} required={required} errors={errors} hint={odd && <Odd>{hint}</Odd>}>
      <TextField {...input} id={`p-${key}`} label={label} list={key === 'country' ? COUNTRY_LIST : undefined} invalid={errors.length > 0} value={value} onSave={(v) => config.save('profile.yaml', key, v)} />
    </Row>
  )
}

/** One field for the phone, typed as people write it; the profile keeps the country code apart, as many forms ask for it. */
function PhoneRow({ config, profile, required }: { config: Config; profile: ProfileValues; required: boolean }) {
  const errors = [...config.problemsAt('phone_country_code'), ...config.problemsAt('phone')]
  const noCode = profile.phone.trim() !== '' && !profile.phone_country_code.trim()
  return (
    <Row title="Phone" help={config.help('profile.phone')} htmlFor="p-phone" required={required} errors={errors} hint={noCode && <Odd>Start with your country code, such as +44.</Odd>}>
      <TextField id="p-phone" label="Phone" type="tel" autoComplete="tel" placeholder="+44 7700 900123" invalid={errors.length > 0} value={joinPhone(profile)} onSave={(v) => config.saveAll('profile.yaml', { ...splitPhone(v) })} />
    </Row>
  )
}

/** Yes or no, the only answers jobbot can give on a form; anything else in the file is shown to be replaced. */
function Sponsorship({ config, value, required }: { config: Config; value: string; required: boolean }) {
  const answer = value.trim().toLowerCase()
  const other = answer !== '' && answer !== 'yes' && answer !== 'no'
  return (
    <Row
      title="Needs sponsorship"
      help={config.help('profile.needs_sponsorship')}
      htmlFor="p-sponsorship"
      required={required}
      errors={config.problemsAt('needs_sponsorship')}
      hint={other && <Odd>The file says “{value}”. Forms are only answered from Yes or No.</Odd>}
    >
      <Select value={other || !answer ? '' : answer} onValueChange={(v) => void config.save('profile.yaml', 'needs_sponsorship', v === 'unset' ? '' : v)}>
        <SelectTrigger id="p-sponsorship" aria-label="Needs sponsorship" className={`w-full ${QUIET}`}>
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="yes">Yes</SelectItem>
          <SelectItem value="no">No</SelectItem>
          {answer && <SelectItem value="unset">Not set</SelectItem>}
        </SelectContent>
      </Select>
    </Row>
  )
}
