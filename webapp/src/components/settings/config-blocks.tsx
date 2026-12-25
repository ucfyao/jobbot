import { Fragment, useEffect, useRef, useState } from 'react'
import type { ConfigView, CvImported, FormFile, ProfileValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { BLOCK_OF } from '@/lib/config-files'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { saysSomething } from '@/lib/markdown'
import { joinPhone, type Phone, splitPhone } from '@/lib/phone'
import { mayLeave } from '@/lib/unsaved'
import { FileSection } from './as-text'
import { YourCv } from './cv-list'
import { ANSWER_KEYS, FixedAnswers, answerProblems } from './fixed-answers'
import { LongInput, Problems, SaveBar, Section, useConfigForm } from './form-kit'
import { IntegrationsSettings } from './integrations-settings'
import { useTextFile } from './use-text-file'

const KEYS = [
  ...(['first_name', 'last_name', 'email', 'phone_country_code', 'phone', 'location', 'linkedin_url', 'github_url', 'website_url'] as const),
  ...(['work_rights', 'needs_sponsorship', 'notice_period'] as const),
  ...(['street', 'city', 'region', 'postal_code', 'country', 'highest_degree'] as const),
]

interface Contact {
  key: 'first_name' | 'last_name' | 'email' | 'location' | 'linkedin_url' | 'github_url' | 'website_url'
  label: string
  placeholder?: string
  type?: 'email' | 'tel' | 'url'
  autoComplete?: string
  looksRight?: RegExp // what a filled-in value should look like; `hint` says so when it does not
  hint?: string
  required?: boolean // a run does not start without it
}

const CONTACT: Contact[] = [
  { key: 'first_name', label: 'First name', autoComplete: 'given-name', required: true },
  { key: 'last_name', label: 'Last name', autoComplete: 'family-name', required: true },
  {
    key: 'email',
    label: 'Email',
    placeholder: 'you@example.com',
    type: 'email',
    autoComplete: 'email',
    looksRight: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    hint: 'This does not look like an email address.',
    required: true,
  },
  { key: 'location', label: 'Location', placeholder: 'Where you live', required: true },
  {
    key: 'linkedin_url',
    label: 'LinkedIn',
    placeholder: 'https://www.linkedin.com/in/…',
    type: 'url',
    looksRight: /^(https?:\/\/)?([\w-]+\.)?linkedin\.com\/\S+$/i,
    hint: 'This does not look like a LinkedIn address.',
  },
  {
    key: 'github_url',
    label: 'GitHub',
    placeholder: 'https://github.com/…',
    type: 'url',
    looksRight: /^(https?:\/\/)?(www\.)?github\.com\/\S+$/i,
    hint: 'This does not look like a GitHub address.',
  },
  {
    key: 'website_url',
    label: 'Website',
    placeholder: 'https://…',
    type: 'url',
    autoComplete: 'url',
    looksRight: /^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i,
    hint: 'This does not look like a web address.',
  },
]

/** Whether a CV says the same as the page, written another way ("Leeds" for "Leeds, UK", an address without https). */
function sameDetail(key: string, now: string, given: string): boolean {
  const plain = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
  return plain(now) === plain(given) || (key === 'location' && plain(now).startsWith(`${plain(given)},`))
}

interface Props {
  config: ConfigView
  signIns: string // how the sign-ins and Gmail stand, in a few words
  busy: boolean
  at: { id: string } | null // the block to show, opened when it is folded; a new object goes there again
  onSaved: () => void
  onRun: () => void // where the settings of a run have their forms
  onNext: (() => void) | null // what to set up after this page, when something is left
}

/** Every config file, one block each: what every run needs first, and the rest folded to a line. */
export function ConfigBlocks({ config, signIns, busy, at, onSaved, onRun, onNext }: Props) {
  const { profile, answers, settings, employers } = config
  const cvs = config.files.filter((f) => f.name.startsWith('masters/') && f.exists).map((f) => f.name)
  const form = useConfigForm('profile.yaml', profile, KEYS, onSaved)
  const answersForm = useConfigForm('answers.yaml', answers, [...ANSWER_KEYS], onSaved, answerProblems)
  const wants = useTextFile('preferences.md', 'the work you want', onSaved, { notes: true })
  const letter = useTextFile('cover_template.md', 'your cover letter style', onSaved)
  const forms = [{ ...form, file: 'profile.yaml' }, { ...answersForm, file: 'answers.yaml' }, wants, letter]
  const [fromCv, setFromCv] = useState('') // what a CV just filled in, not saved yet
  const [asText, setAsText] = useState<FormFile | null>(null)
  const [unfolded, setUnfolded] = useState<string[]>([])
  const latest = useRef(form) // reading a CV takes a while: fill in what is still empty when it is done
  latest.current = form

  useEffect(() => {
    if (!at) return
    setUnfolded((ids) => [...ids, at.id])
    requestAnimationFrame(() => document.getElementById(at.id)?.scrollIntoView({ block: 'start' }))
  }, [at])

  useEffect(() => {
    if (!form.dirty) setFromCv('') // saved, or discarded
  }, [form.dirty])

  /** A new CV fills in what is empty; one that replaces another also changes what it says differently. */
  function fillContact(contact: CvImported['contact'], replaced: boolean) {
    const now = latest.current.draft
    if (!now) return
    const { phone = '', phone_country_code = '' } = contact
    const names: string[] = []
    for (const { key, label } of CONTACT) {
      const given = contact[key]
      if (!given || (now[key].trim() && (!replaced || sameDetail(key, now[key], given)))) continue
      latest.current.set(key, given)
      names.push(label)
    }
    // A number and its code belong together.
    const digits = (p: Phone) => joinPhone(p).replace(/\D/g, '')
    const empty = !now.phone.trim() && !now.phone_country_code.trim()
    if (phone && (empty || (replaced && !digits(now).endsWith(digits({ phone, phone_country_code }))))) {
      latest.current.set('phone', phone)
      latest.current.set('phone_country_code', phone_country_code)
      names.push('Phone')
    }
    if (names.length === 0) return
    setFromCv(replaced ? `Changed to match your new CV: ${names.join(', ')}.` : `Filled in ${names.length} ${names.length === 1 ? 'detail' : 'details'} from your CV.`)
  }

  function toggle(file: FormFile) {
    if (!mayLeave()) return
    for (const each of forms) each.reset()
    setAsText(asText === file ? null : file)
  }
  const block = (file: FormFile) => ({
    id: BLOCK_OF[file],
    file,
    broken: config[VALUES[file]] === null,
    open: asText === file,
    locked: asText !== null && asText !== file,
    onToggle: () => toggle(file),
    onClose: () => setAsText(null),
    onSaved,
  })
  const fold = (id: string, status: string, mustShow = false) => ({
    open: mustShow || unfolded.includes(id),
    status,
    onToggle: () => setUnfolded((ids) => (ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id])),
  })
  const inRun = (
    <Button variant="outline" size="sm" onClick={onRun}>
      Open Run…
    </Button>
  )

  const d = form.draft
  const loads = profile !== null && d !== null
  const sponsorship = d?.needs_sponsorship.trim().toLowerCase() ?? ''
  const answered = answersForm.draft?.answers.filter((rule) => rule.answer.trim()).length ?? 0
  const companies = employers ? Object.values(employers).reduce((n, list) => n + list.length, 0) : 0

  // The same facts the server asks for before a run (facts/readiness.py), as the page stands now.
  const needed: [boolean, string, string][] = loads
    ? [
        [cvs.length === 0, 'your CV', 'your-cv'],
        [!d.first_name.trim(), 'first name', 'p-first_name'],
        [!d.last_name.trim(), 'last name', 'p-last_name'],
        [!d.email.trim(), 'email', 'p-email'],
        [!d.phone_country_code.trim() || !d.phone.trim(), 'phone', 'p-phone'],
        [!d.location.trim(), 'location', 'p-location'],
        [!d.work_rights.trim(), 'work rights', 'p-work_rights'],
        [sponsorship !== 'yes' && sponsorship !== 'no', 'sponsorship', 'p-sponsorship'],
        [wants.loaded && !saysSomething(wants.text), 'the work you want', 'p-wants'],
      ]
    : []
  const left = needed.filter(([missing]) => missing)

  return (
    <div className="space-y-4">
      {left.length > 0 && asText === null && (
        <p className="text-sm text-muted-foreground">
          Still needed:{' '}
          {left.map(([, label, id], i) => (
            <span key={id}>
              {i > 0 && ', '}
              <button type="button" className={LINK} onClick={() => show(id)}>
                {label}
              </button>
            </span>
          ))}
        </p>
      )}
      <YourCv files={cvs} onSaved={onSaved} onContact={fillContact} locked={asText !== null} />

      <FileSection title="Your details" description="The header of every CV and cover letter, and the answers to these questions on forms." {...block('profile.yaml')}>
        {fromCv && form.dirty && (
          <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
            {fromCv} Check, then save.
          </p>
        )}
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          {CONTACT.map((contact) => (
            <Fragment key={contact.key}>
              <ContactField form={form} contact={contact} />
              {contact.key === 'email' && <PhoneField form={form} />}
            </Fragment>
          ))}
        </FieldGroup>
        <Group title="Right to work" about="Your own words: jobbot never reads these from your CV, and never guesses them.">
          <LongField form={form} name="work_rights" label="Work rights" placeholder="e.g. citizen, permanent resident, or a visa with its subclass and end date" required wide />
          <Sponsorship form={form} />
          <LongField form={form} name="notice_period" label="Notice period" placeholder="e.g. 2 weeks" />
        </Group>
        <Group title="Address and education" about="Optional: some forms ask. What is left empty is asked of you.">
          {ADDRESS.map(([part, label, auto]) => (
            <Field key={part} className={part === 'street' ? 'sm:col-span-2' : undefined}>
              <FieldLabel htmlFor={`p-${part}`}>{label}</FieldLabel>
              <Input id={`p-${part}`} autoComplete={auto} list={part === 'country' ? COUNTRY_LIST : undefined} value={d?.[part] ?? ''} onChange={(e) => form.set(part, e.target.value)} />
              {part === 'country' && <CountryList />}
            </Field>
          ))}
          <LongField form={form} name="highest_degree" label="Highest degree" placeholder="e.g. Bachelor's degree in your field" />
        </Group>
      </FileSection>

      <Section title="The work you want" description="Every posting is scored against this." locked={asText !== null}>
        <Textarea
          id="p-wants"
          aria-label="The work you want"
          className="max-h-96 min-h-28"
          placeholder="In plain words: the roles and seniority you want, your field and tools, where and how you work, and what a job must not have."
          disabled={!wants.loaded}
          value={wants.text}
          onChange={(e) => wants.setText(e.target.value)}
        />
      </Section>

      <FileSection
        title="Answers for forms"
        description="Expected salary and other questions forms ask. One with no answer here is asked of you."
        fold={fold(BLOCK_OF['answers.yaml'], answered ? `${answered} ${answered === 1 ? 'answer' : 'answers'}` : 'Expected salary and other questions. None answered: you are asked.', answersForm.problems.length > 0)}
        {...block('answers.yaml')}
      >
        <FixedAnswers form={answersForm} />
      </FileSection>

      <Section
        title="Cover letter style"
        description="Every cover letter follows this. Empty: jobbot decides."
        locked={asText !== null}
        fold={fold('letter', letter.text.trim() ? 'Yours' : 'jobbot decides')}
      >
        <Textarea
          id="p-letter"
          aria-label="Cover letter style"
          className="max-h-96 min-h-28"
          placeholder="How your letters should read: their structure, length and tone, and how you sign off."
          disabled={!letter.loaded}
          value={letter.text}
          onChange={(e) => letter.setText(e.target.value)}
        />
      </Section>

      <FileSection title="Search and run settings" description="Searches, scoring, models, limits and sending." action={inRun} {...block('settings.yaml')} />
      <FileSection
        title="Companies you follow"
        description={companies ? `${companies} ${companies === 1 ? 'company' : 'companies'}, searched directly` : 'None yet. Their own job boards are searched directly.'}
        action={settings && inRun}
        {...block('employers.yaml')}
      />
      <Section id="sign-ins" title="Sign-ins and Gmail" description="To apply on LinkedIn, Indeed and SEEK, and to read replies." locked={asText !== null} fold={fold('sign-ins', signIns)}>
        <IntegrationsSettings busy={busy} />
      </Section>

      <SaveBar forms={forms} />
      {/* In the place of the save bar, once everything needed is saved. */}
      {loads && left.length === 0 && wants.loaded && onNext && asText === null && !forms.some((f) => f.dirty) && (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-lg border bg-background/95 px-4 py-3 text-sm shadow-lg backdrop-blur">
          <span className="mr-auto">Next: choose what to search for</span>
          <Button size="sm" onClick={onNext}>
            Set searches
          </Button>
        </div>
      )}
    </div>
  )
}

// Where the config view holds the values of each file.
const VALUES = { 'profile.yaml': 'profile', 'answers.yaml': 'answers', 'settings.yaml': 'settings', 'employers.yaml': 'employers' } as const

const LINK = 'cursor-pointer rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

const ADDRESS = [
  ['street', 'Street', 'street-address'],
  ['city', 'City', 'address-level2'],
  ['region', 'State / region', 'address-level1'],
  ['postal_code', 'Postal code', 'postal-code'],
  ['country', 'Country', 'country-name'],
] as const

/** Goes to a field or a block of this page, and into it when it takes text. */
function show(id: string) {
  const target = document.getElementById(id)
  target?.scrollIntoView({ block: 'center' })
  target?.focus({ preventScroll: true })
}

/** Some fields of a block, under a heading of their own. */
function Group({ title, about, children }: { title: string; about: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4 border-t pt-5">
      <div>
        <h3 className="font-medium">{title}</h3>
        <p className="text-muted-foreground">{about}</p>
      </div>
      <FieldGroup className="grid gap-4 sm:grid-cols-2">{children}</FieldGroup>
    </div>
  )
}

type ProfileForm = ReturnType<typeof useConfigForm<ProfileValues, (typeof KEYS)[number]>>

/** Says a field is required, until it is filled in. */
const Required = ({ value }: { value: string }) => (value.trim() ? null : <span className="text-xs font-normal text-muted-foreground"> required</span>)

/** One contact detail. Leaving the field checks what it looks like; that is a hint only, it can still be saved. */
function ContactField({ form, contact: { key, label, looksRight, hint, required, ...input } }: { form: ProfileForm; contact: Contact }) {
  const [editing, setEditing] = useState(false)
  const value = form.draft?.[key] ?? ''
  const odd = !editing && looksRight !== undefined && value.trim() !== '' && !looksRight.test(value.trim())
  return (
    <Field>
      <FieldLabel htmlFor={`p-${key}`}>
        {label}
        {required && <Required value={value} />}
      </FieldLabel>
      <Input
        {...input}
        id={`p-${key}`}
        aria-required={required ? true : undefined}
        aria-invalid={form.invalid(key) || undefined}
        aria-describedby={odd ? `p-${key}-hint` : undefined}
        value={value}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => form.set(key, e.target.value)}
      />
      {odd && (
        <p id={`p-${key}-hint`} className="text-sm text-amber-700 dark:text-amber-400">
          {hint}
        </p>
      )}
      <Problems errors={form.problemsAt(key)} />
    </Field>
  )
}

/** One field for the phone, typed as people write it; the profile keeps the country code apart, as many forms ask for it. */
function PhoneField({ form }: { form: ProfileForm }) {
  const [typed, setTyped] = useState<string | null>(null) // as typed, while in the field
  const { phone_country_code = '', phone = '' } = form.draft ?? {}
  const noCode = typed === null && phone.trim() !== '' && !phone_country_code.trim()
  const invalid = form.invalid('phone') || form.invalid('phone_country_code')
  return (
    <Field>
      <FieldLabel htmlFor="p-phone">
        Phone <Required value={phone_country_code.trim() && phone} />
      </FieldLabel>
      <Input
        id="p-phone"
        type="tel"
        autoComplete="tel"
        placeholder="With the country code, e.g. +44 7700 900123"
        aria-required
        aria-invalid={invalid || undefined}
        aria-describedby={noCode ? 'p-phone-hint' : undefined}
        value={typed ?? joinPhone({ phone_country_code, phone })}
        onBlur={() => setTyped(null)}
        onChange={(e) => {
          setTyped(e.target.value)
          const parts = splitPhone(e.target.value)
          form.set('phone_country_code', parts.phone_country_code)
          form.set('phone', parts.phone)
        }}
      />
      {noCode && (
        <p id="p-phone-hint" className="text-sm text-amber-700 dark:text-amber-400">
          Start with your country code, such as +44.
        </p>
      )}
      <Problems errors={[...form.problemsAt('phone_country_code'), ...form.problemsAt('phone')]} />
    </Field>
  )
}

/** A detail that may take more than a line. */
function LongField({ form, name, label, placeholder, required = false, wide = false }: { form: ProfileForm; name: 'work_rights' | 'notice_period' | 'highest_degree'; label: string; placeholder: string; required?: boolean; wide?: boolean }) {
  const value = form.draft?.[name] ?? ''
  return (
    <Field className={wide ? 'sm:col-span-2' : undefined}>
      <FieldLabel htmlFor={`p-${name}`}>
        {label}
        {required && <Required value={value} />}
      </FieldLabel>
      <LongInput id={`p-${name}`} placeholder={placeholder} value={value} onChange={(v) => form.set(name, v)} />
      <Problems errors={form.problemsAt(name)} />
    </Field>
  )
}

/** Yes or no, the only answers jobbot can give on a form; anything else in the file is shown to be replaced. */
function Sponsorship({ form }: { form: ProfileForm }) {
  const value = form.draft?.needs_sponsorship ?? ''
  const answer = value.trim().toLowerCase()
  const other = answer !== '' && answer !== 'yes' && answer !== 'no'
  return (
    <Field>
      <FieldLabel htmlFor="p-sponsorship">
        Needs visa sponsorship <Required value={answer} />
      </FieldLabel>
      <Select value={other ? '' : answer || 'unset'} onValueChange={(v) => form.set('needs_sponsorship', v === 'unset' ? '' : v)}>
        <SelectTrigger id="p-sponsorship" className="w-full" aria-describedby={other ? 'p-sponsorship-hint' : undefined}>
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="yes">Yes</SelectItem>
          <SelectItem value="no">No</SelectItem>
          <SelectItem value="unset">Not set</SelectItem>
        </SelectContent>
      </Select>
      {other && (
        <p id="p-sponsorship-hint" className="text-sm text-amber-700 dark:text-amber-400">
          The file says “{value}”. Forms are only answered from Yes or No.
        </p>
      )}
    </Field>
  )
}
