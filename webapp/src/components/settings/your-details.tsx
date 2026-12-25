import { useState } from 'react'
import type { CvImported, ProfileValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Config } from '@/hooks/useConfig'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { joinPhone, type Phone, splitPhone } from '@/lib/phone'
import { useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'
import { Field, Group, oneLine, QUIET, Row, SaveBar } from './form-kit'

// What "Discard your changes?" calls the edits here.
export const DETAILS = 'your details'
export const FROM_CV = 'the details from your CV'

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

/** Whether a CV says the same as the page, written another way ("Leeds" for "Leeds, UK", an address without https). */
function sameDetail(key: string, now: string, given: string): boolean {
  const plain = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
  return plain(now) === plain(given) || (key === 'location' && plain(now).startsWith(`${plain(given)},`))
}

/** What a CV would change in the details. */
export interface Found {
  label: string
  now: string
  given: string
  values: Partial<ProfileValues>
}

export function whatIsNew(profile: ProfileValues, contact: CvImported['contact'], replaced: boolean): Found[] {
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

type Key = TextKey | 'phone' | 'needs_sponsorship' // the phone is one field here, two in the file

interface Props {
  config: Config
  profile: ProfileValues
  needs: Set<string> // the facts a run still misses
  read: Found[] // what a CV just read says, to be saved or left
  onRead: () => void
}

/** The person's details. They go on every CV and form, so nothing is saved before Save, all changes in one. */
export function YourDetails({ config, profile, needs, read, onRead }: Props) {
  const [typed, setTyped] = useState<Partial<Record<Key, string>>>({})
  const [saving, setSaving] = useState(false)
  const [at, setAt] = useState('') // the field being typed in: a half-written address is not odd yet
  const saved = (key: Key) => (key === 'phone' ? joinPhone(profile) : profile[key])
  const changed = (key: Key) => typed[key] !== undefined && oneLine(typed[key]) !== saved(key)
  const changes = (Object.keys(typed) as Key[]).filter(changed)
  useUnsaved(DETAILS, changes.length > 0 && !saving)

  const set = (key: Key, value: string) => setTyped((t) => ({ ...t, [key]: value }))
  const putBack = (key: Key) => setTyped(({ [key]: _gone, ...rest }) => rest)

  async function save() {
    if (saving || changes.length === 0) return
    const values: Partial<ProfileValues> = {}
    for (const key of changes) {
      const value = oneLine(typed[key] ?? '')
      if (key === 'phone') Object.assign(values, splitPhone(value))
      else values[key] = value
    }
    setSaving(true)
    if (await config.saveAll('profile.yaml', values)) setTyped({})
    setSaving(false)
  }

  /** What every field here has in common. */
  const field = (key: Key, label: string) => ({
    id: `p-${key}`,
    label,
    value: typed[key] ?? saved(key),
    quiet: !changed(key),
    onChange: (value: string) => set(key, value),
    onEnter: () => void save(),
    onEscape: typed[key] !== undefined ? () => putBack(key) : undefined,
  })

  /** One detail. What it should look like is a hint only: it is saved all the same. */
  function detail({ key, label, looksRight, hint, ...input }: Detail, required = false) {
    const errors = config.problemsAt(key)
    const value = (typed[key] ?? saved(key)).trim()
    const odd = looksRight !== undefined && value !== '' && at !== `p-${key}` && !looksRight.test(value)
    return (
      <Row key={key} title={label} help={config.help(`profile.${key}`)} htmlFor={`p-${key}`} required={required && !value} changed={changed(key)} errors={errors} hint={odd && <Odd>{hint}</Odd>}>
        <Field {...input} {...field(key, label)} list={key === 'country' ? COUNTRY_LIST : undefined} invalid={errors.length > 0} />
      </Row>
    )
  }

  // One field for the phone, typed as people write it; the profile keeps the country code apart, as many forms ask for it.
  const phoneErrors = [...config.problemsAt('phone_country_code'), ...config.problemsAt('phone')]
  const phone = splitPhone(typed.phone ?? saved('phone'))
  const noCode = phone.phone !== '' && !phone.phone_country_code && at !== 'p-phone'
  return (
    <>
      {read.length > 0 && (
        <div role="status" className="mb-3 rounded-lg bg-muted/60 p-3 text-sm">
          <p className="font-medium">Your CV says</p>
          <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
            {read.map(({ label, now, given }) => (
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
            <Button size="sm" variant="ghost" onClick={() => onRead()}>
              Leave as is
            </Button>
            <Button
              size="sm"
              onClick={async () => {
                if (await config.saveAll('profile.yaml', Object.assign({}, ...read.map((f) => f.values)))) onRead()
              }}
            >
              Save to your details
            </Button>
          </div>
        </div>
      )}
      <div className="grid gap-x-10 sm:grid-cols-2 [&_:is(input,textarea)]:scroll-mb-20" onFocus={(e) => setAt(e.target.id)} onBlur={() => setAt('')}>
        {NAME.map((of) => detail(of, needs.has(of.key === 'email' ? 'email' : 'name')))}
        <Row title="Phone" help={config.help('profile.phone')} htmlFor="p-phone" required={needs.has('phone')} changed={changed('phone')} errors={phoneErrors} hint={noCode && <Odd>Start with your country code, such as +44.</Odd>}>
          <Field {...field('phone', 'Phone')} type="tel" autoComplete="tel" placeholder="+44 7700 900123" invalid={phoneErrors.length > 0} />
        </Row>
        {LINKS.map((of) => detail(of, of.key === 'location' && needs.has('location')))}
        <Group title="Right to work" />
        <div className="sm:col-span-2">{detail(RIGHTS, needs.has('work_rights'))}</div>
        <Sponsorship config={config} value={typed.needs_sponsorship ?? profile.needs_sponsorship} required={needs.has('sponsorship')} changed={changed('needs_sponsorship')} onChange={(value) => set('needs_sponsorship', value)} />
        {detail(NOTICE)}
        <Group title="Address, for forms that ask" />
        {ADDRESS.map((of) => detail(of))}
        <CountryList />
      </div>
      <SaveBar changes={changes.length} saving={saving} onSave={() => void save()} onCancel={() => setTyped({})} />
    </>
  )
}

const Odd = ({ children }: { children: React.ReactNode }) => <span className="text-amber-700 dark:text-amber-400">{children}</span>

interface SponsorshipProps {
  config: Config
  value: string
  required: boolean
  changed: boolean
  onChange: (value: string) => void
}

/** Yes or no, the only answers jobbot can give on a form; anything else in the file is shown to be replaced. */
function Sponsorship({ config, value, required, changed, onChange }: SponsorshipProps) {
  const answer = value.trim().toLowerCase()
  const other = answer !== '' && answer !== 'yes' && answer !== 'no'
  return (
    <Row
      title="Needs sponsorship"
      help={config.help('profile.needs_sponsorship')}
      htmlFor="p-sponsorship"
      required={required && !answer}
      changed={changed}
      errors={config.problemsAt('needs_sponsorship')}
      hint={other && <Odd>The file says “{value}”. Forms are only answered from Yes or No.</Odd>}
    >
      <Select value={other || !answer ? '' : answer} onValueChange={(v) => onChange(v === 'unset' ? '' : v)}>
        <SelectTrigger id="p-sponsorship" aria-label="Needs sponsorship" className={cn('w-full', !changed && QUIET)}>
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
