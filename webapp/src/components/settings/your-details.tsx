import { useCallback, useEffect, useRef, useState } from 'react'
import type { CvImported, ProfileValues } from '@/api/types'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { Config } from '@/hooks/useConfig'
import { BLOCK_OF } from '@/lib/config-files'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { joinPhone, type Phone, splitPhone } from '@/lib/phone'
import { showIn } from '@/lib/show'
import { useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'
import { Field, Group, Needed, oneLine, QUIET, Row, SaveBar } from './form-kit'
import { FillFromCv } from './read-cv'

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

/** A CV just read; `replaced`: it took the place of another. */
export interface ReadCv {
  contact: CvImported['contact']
  replaced: boolean
}

/** What a CV would change in the details. */
function whatIsNew(profile: ProfileValues, { contact, replaced }: ReadCv): { key: Key; now: string; given: string }[] {
  const found: { key: Key; now: string; given: string }[] = []
  for (const { key } of CONTACT) {
    const given = contact[key]
    const now = profile[key]
    // A new CV fills in what is empty; one that replaces another also changes what it says differently.
    if (given && (!now.trim() || (replaced && !sameDetail(key, now, given)))) found.push({ key, now, given })
  }
  // A number and its code belong together.
  const { phone = '', phone_country_code = '' } = contact
  const digits = (p: Phone) => joinPhone(p).replace(/\D/g, '')
  const given = { phone, phone_country_code }
  if (phone && (!digits(profile) || (replaced && !digits(profile).endsWith(digits(given))))) found.push({ key: 'phone', now: joinPhone(profile), given: joinPhone(given) })
  return found
}

// What a run cannot do without, as the page shows it: the fact it belongs to (facts/readiness.py) and its field.
const REQUIRED: { key: Key; need: string; label: string; id: string; inCv: boolean }[] = [
  { key: 'first_name', need: 'name', label: 'First name', id: 'p-first_name', inCv: true },
  { key: 'last_name', need: 'name', label: 'Last name', id: 'p-last_name', inCv: true },
  { key: 'email', need: 'email', label: 'Email', id: 'p-email', inCv: true },
  { key: 'phone', need: 'phone', label: 'Phone', id: 'p-phone', inCv: true },
  { key: 'location', need: 'location', label: 'Location', id: 'p-location', inCv: true },
  { key: 'work_rights', need: 'work_rights', label: 'Work rights', id: 'p-work_rights', inCv: false },
  { key: 'needs_sponsorship', need: 'sponsorship', label: 'Needs sponsorship', id: 'p-sponsorship', inCv: false },
]
const valueOf = (profile: ProfileValues, key: Key) => (key === 'phone' ? joinPhone(profile) : profile[key])
const emptyIn = (profile: ProfileValues) => REQUIRED.filter(({ key }) => !valueOf(profile, key).trim())

/** Where to start: at the CV while it can still fill something in, else at the first empty field. */
export function firstEmpty(profile: ProfileValues, noCv: boolean): string | undefined {
  const empty = emptyIn(profile)
  return !noCv && empty.some((r) => r.inCv) ? 'fill-from-cv' : empty[0]?.id
}

type Key = TextKey | 'phone' | 'needs_sponsorship' // the phone is one field here, two in the file

interface Props {
  config: Config
  profile: ProfileValues
  needs: Set<string> // the facts a run still misses
  read: ReadCv | null // from the CVs above, to be filled in here
  onRead: () => void // it is
  noCv: boolean // the first one is added above, which fills this in as well
}

/** The person's details. They go on every CV and form, so nothing is saved before Save, all changes in one. */
export function YourDetails({ config, profile, needs, read, onRead, noCv }: Props) {
  const [typed, setTyped] = useState<Partial<Record<Key, string>>>({})
  const [saving, setSaving] = useState(false)
  const [at, setAt] = useState('') // the field being typed in: a half-written address is not odd yet
  const [cv, setCv] = useState<number | 'saved' | null>(null) // how many details the CV just read filled in; null: none was read
  const [was, setWas] = useState<Partial<Record<Key, string>>>({}) // what a CV put something else in place of
  const saved = (key: Key) => valueOf(profile, key)
  const changed = (key: Key) => typed[key] !== undefined && oneLine(typed[key]) !== saved(key)
  const changes = (Object.keys(typed) as Key[]).filter(changed)
  useUnsaved(DETAILS, changes.length > 0 && !saving)

  const set = (key: Key, value: string) => setTyped((t) => ({ ...t, [key]: value }))
  const now = (key: Key) => typed[key] ?? saved(key)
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
    if (await config.saveAll('profile.yaml', values)) {
      setTyped({})
      setWas({})
      if (cv !== null) setCv('saved')
    }
    setSaving(false)
  }

  function cancel() {
    setTyped({})
    setWas({})
    setCv(null)
  }

  const needed = (key: Key) => REQUIRED.some((r) => r.key === key && needs.has(r.need)) && !now(key).trim()
  const left = REQUIRED.filter((r) => needed(r.key))
  const unread = cv === null && emptyIn(profile).some((r) => r.inCv) // a CV could still fill something in

  // Reading a CV takes a while: it is compared with the details as they are when it is done.
  const page = useRef({ profile, typed, changed, unread })
  page.current = { profile, typed, changed, unread }
  /** Puts what a CV says in the fields, to be checked and saved. What is being typed stays. */
  const take = useCallback((from: ReadCv) => {
    const { profile, typed, changed, unread } = page.current
    const found = whatIsNew(profile, from).filter((f) => !changed(f.key))
    if (found.length === 0 && !unread) return // nothing new, and nothing was asked for
    const filled = { ...typed, ...Object.fromEntries(found.map((f) => [f.key, f.given])) }
    setTyped(filled)
    setWas(Object.fromEntries(found.filter((f) => f.now).map((f) => [f.key, f.now])))
    setCv(found.length)
    showIn(BLOCK_OF['profile.yaml'], REQUIRED.find((r) => !(filled[r.key] ?? valueOf(profile, r.key)).trim())?.id)
  }, [])
  useEffect(() => {
    if (!read) return
    take(read)
    onRead()
  }, [read]) // eslint-disable-line react-hooks/exhaustive-deps

  /** What every field here has in common. */
  const field = (key: Key, label: string) => ({
    id: `p-${key}`,
    label,
    value: now(key),
    required: needed(key),
    quiet: !changed(key),
    onChange: (value: string) => set(key, value),
    onEnter: () => void save(),
    onEscape: typed[key] !== undefined ? () => putBack(key) : undefined,
  })

  /** What the CV replaced here, with the way back. */
  const before = (key: Key) =>
    was[key] !== undefined &&
    changed(key) && (
      <>
        Was {was[key]}{' '}
        <button type="button" className="cursor-pointer rounded-sm text-foreground underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:py-2.5" onClick={() => putBack(key)}>
          Put back
        </button>
      </>
    )

  /** One detail. What it should look like is a hint only: it is saved all the same. */
  function detail({ key, label, looksRight, hint, ...input }: Detail) {
    const errors = config.problemsAt(key)
    const value = now(key).trim()
    const odd = looksRight !== undefined && value !== '' && at !== `p-${key}` && !looksRight.test(value)
    return (
      <Row key={key} title={label} help={config.help(`profile.${key}`)} htmlFor={`p-${key}`} changed={changed(key)} errors={errors} hint={odd ? <Odd>{hint}</Odd> : before(key)}>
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
      {unread && !noCv && <FillFromCv onContact={(contact) => take({ contact, replaced: false })} />}
      {typeof cv === 'number' && (cv === 0 || changes.length > 0) && (
        <div role="status" className="mb-3 rounded-lg bg-muted/60 p-3 text-sm">
          <p className="font-medium">{cv === 0 ? 'Your CV gives no contact details' : `Filled in ${cv === 1 ? '1 detail' : `${cv} details`} from your CV. Check ${cv === 1 ? 'it' : 'them'}, then save.`}</p>
          {left.length > 0 && <p className="mt-0.5 text-muted-foreground">Left for you: {left.map((r) => r.label).join(', ')}</p>}
        </div>
      )}
      <div className="grid gap-x-10 sm:grid-cols-2 [&_:is(input,textarea)]:scroll-mb-20" onFocus={(e) => setAt(e.target.id)} onBlur={() => setAt('')}>
        {NAME.map((of) => detail(of))}
        <Row title="Phone" help={config.help('profile.phone')} htmlFor="p-phone" changed={changed('phone')} errors={phoneErrors} hint={noCode ? <Odd>Start with your country code, such as +44.</Odd> : before('phone')}>
          <Field {...field('phone', 'Phone')} type="tel" autoComplete="tel" placeholder="+44 7700 900123" invalid={phoneErrors.length > 0} />
        </Row>
        {LINKS.map((of) => detail(of))}
        <Group title="Right to work" />
        <div className="sm:col-span-2">{detail(RIGHTS)}</div>
        <Sponsorship config={config} value={now('needs_sponsorship')} required={needed('needs_sponsorship')} changed={changed('needs_sponsorship')} onChange={(value) => set('needs_sponsorship', value)} />
        {detail(NOTICE)}
        <Group title="Address, for forms that ask" />
        {ADDRESS.map((of) => detail(of))}
        <CountryList />
      </div>
      <SaveBar changes={changes.length} saving={saving} onSave={() => void save()} onCancel={cancel} />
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
      changed={changed}
      errors={config.problemsAt('needs_sponsorship')}
      hint={other && <Odd>The file says “{value}”. Forms are only answered from Yes or No.</Odd>}
    >
      <Needed on={required} className="right-8">
        <Select value={other || !answer ? '' : answer} onValueChange={(v) => onChange(v === 'unset' ? '' : v)}>
          <SelectTrigger id="p-sponsorship" aria-label="Needs sponsorship" aria-required={required || undefined} className={cn('w-full', !changed && !required && QUIET)}>
            <SelectValue placeholder="Choose" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="yes">Yes</SelectItem>
            <SelectItem value="no">No</SelectItem>
            {answer && <SelectItem value="unset">Not set</SelectItem>}
          </SelectContent>
        </Select>
      </Needed>
    </Row>
  )
}
