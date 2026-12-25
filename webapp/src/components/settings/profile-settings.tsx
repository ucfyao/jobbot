import { Fragment, useEffect, useRef, useState } from 'react'
import type { AnswersValues, CvImported, FormFile, ProfileValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { saysSomething } from '@/lib/markdown'
import { joinPhone, type Phone, splitPhone } from '@/lib/phone'
import { mayLeave } from '@/lib/unsaved'
import { FileSection } from './as-text'
import { YourCv } from './cv-list'
import { ANSWER_KEYS, type AnswersForm, FixedAnswers, answerProblems, salaryRule } from './fixed-answers'
import { LongInput, Problems, SaveBar, Section, useConfigForm } from './form-kit'
import { useTextFile } from './use-text-file'

const KEYS = ['personal', 'work_authorization', 'availability', 'education_level'] as const

interface Contact {
  key: Exclude<keyof ProfileValues['personal'], 'address' | keyof Phone>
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

// The facts of these sections with a field on the page; an emptied one leaves the file, others stay as they are.
type FactKey = 'work_authorization' | 'availability'
const FIELDS: Record<FactKey, string[]> = {
  work_authorization: ['status', 'sponsorship_needed'],
  availability: ['notice_period'],
}

const toFile = (key: string, value: unknown) => {
  const fields = FIELDS[key as FactKey]
  if (!fields) return value
  return Object.fromEntries(Object.entries(value as Record<string, string>).filter(([name, fact]) => fact.trim() || !fields.includes(name)))
}

/** Whether a CV says the same as the page, written another way ("Leeds" for "Leeds, UK", an address without https). */
function sameDetail(key: string, now: string, given: string): boolean {
  const plain = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
  return plain(now) === plain(given) || (key === 'location' && plain(now).startsWith(`${plain(given)},`))
}

/** The parts of the page with a file behind them, and where in it they are. */
type Block = 'contact' | 'forms' | 'answers' | 'address'
const SOURCE: Record<Block, { file: FormFile; at: string }> = {
  contact: { file: 'profile.yaml', at: 'personal' },
  forms: { file: 'profile.yaml', at: 'work_authorization' },
  answers: { file: 'answers.yaml', at: 'answers' },
  address: { file: 'profile.yaml', at: 'personal.address' },
}

interface Props {
  values: ProfileValues | null // null: profile.yaml does not load
  answers: AnswersValues | null
  cvs: string[] // "masters/main.md", …
  onSaved: () => void
  onNext: (() => void) | null // what to set up after this page, when something is left
}

export function ProfileSettings({ values, answers, cvs, onSaved, onNext }: Props) {
  const form = useConfigForm('profile.yaml', values, [...KEYS], onSaved, toFile)
  const answersForm = useConfigForm('answers.yaml', answers, [...ANSWER_KEYS], onSaved, undefined, answerProblems)
  const wants = useTextFile('preferences.md', 'the work you want', onSaved, { notes: true })
  const letter = useTextFile('cover_template.md', 'your cover letter style', onSaved)
  const forms = [{ ...form, file: 'profile.yaml' }, { ...answersForm, file: 'answers.yaml' }, wants, letter]
  const [fromCv, setFromCv] = useState('') // what a CV just filled in, not saved yet
  const [asText, setAsText] = useState<Block | null>(null)
  const latest = useRef(form) // reading a CV takes a while: fill in what is still empty when it is done
  latest.current = form
  const more = useRef<HTMLDetailsElement>(null)
  const openMore = answersForm.problems.length > 0 || !answers // a field to fix is in there
  useEffect(() => {
    if (openMore && more.current) more.current.open = true
  }, [openMore])

  useEffect(() => {
    if (!form.dirty) setFromCv('') // saved, or discarded
  }, [form.dirty])

  /** A new CV fills in what is empty; one that replaces another also changes what it says differently. */
  function fillContact(contact: CvImported['contact'], replaced: boolean) {
    const personal = latest.current.draft?.personal
    if (!personal) return
    const { phone = '', phone_country_code = '', ...rest } = contact
    const change: Partial<ProfileValues['personal']> = {}
    const names: string[] = []
    for (const { key, label } of CONTACT) {
      const given = rest[key]
      if (!given || (personal[key].trim() && (!replaced || sameDetail(key, personal[key], given)))) continue
      change[key] = given
      names.push(label)
    }
    // A number and its code belong together.
    const digits = (p: Phone) => joinPhone(p).replace(/\D/g, '')
    const empty = !personal.phone.trim() && !personal.phone_country_code.trim()
    if (phone && (empty || (replaced && !digits(personal).endsWith(digits({ phone, phone_country_code }))))) {
      Object.assign(change, { phone, phone_country_code })
      names.push('Phone')
    }
    if (names.length === 0) return
    latest.current.set('personal', { ...personal, ...change })
    setFromCv(replaced ? `Changed to match your new CV: ${names.join(', ')}.` : `Filled in ${names.length} ${names.length === 1 ? 'detail' : 'details'} from your CV.`)
  }

  function toggle(block: Block) {
    if (!mayLeave()) return
    for (const each of forms) each.reset()
    setAsText(asText === block ? null : block)
  }
  const section = (block: Block) => ({
    ...SOURCE[block],
    open: asText === block,
    locked: asText !== null && asText !== block,
    onToggle: () => toggle(block),
    onClose: () => setAsText(null),
    onSaved,
  })

  const d = form.draft
  const loads = values !== null && d !== null
  const status = factField(form, 'work_authorization', 'status')
  const sponsorship = factField(form, 'work_authorization', 'sponsorship_needed').value.trim().toLowerCase()

  // The same facts the server asks for before a run (facts/readiness.py), as the page stands now.
  const needed: [boolean, string, string][] = loads
    ? [
        [cvs.length === 0, 'your CV', 'your-cv'],
        [!d.personal.first_name.trim(), 'first name', 'p-first_name'],
        [!d.personal.last_name.trim(), 'last name', 'p-last_name'],
        [!d.personal.email.trim(), 'email', 'p-email'],
        [!d.personal.phone_country_code.trim() || !d.personal.phone.trim(), 'phone', 'p-phone'],
        [!d.personal.location.trim(), 'location', 'p-location'],
        [!status.value.trim(), 'work rights', 'p-status'],
        [sponsorship !== 'yes' && sponsorship !== 'no', 'sponsorship', 'p-sponsorship'],
        [wants.loaded && !saysSomething(wants.text), 'the work you want', 'p-wants'],
      ]
    : []
  const left = needed.filter(([missing]) => missing)

  return (
    <div className="space-y-6">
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

      <div id="contact">
        <FileSection title="Contact" description="The header of every CV and cover letter, and the answers to contact questions on forms." broken={!loads} {...section('contact')}>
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
        </FileSection>
      </div>

      {loads && (
        <FileSection title="For application forms" description="Your own words: jobbot never reads these from your CV, and never guesses them." {...section('forms')}>
          <FieldGroup className="grid gap-4 sm:grid-cols-2">
            <Field className="sm:col-span-2">
              <FieldLabel htmlFor="p-status">
                Work rights <Required value={status.value} />
              </FieldLabel>
              <LongInput id="p-status" placeholder="e.g. citizen, permanent resident, or a visa with its subclass and end date" {...status} />
            </Field>
            <Sponsorship form={form} />
            <Field>
              <FieldLabel htmlFor="p-notice">Notice period</FieldLabel>
              <LongInput id="p-notice" placeholder="e.g. 2 weeks" {...factField(form, 'availability', 'notice_period')} />
            </Field>
            {answers ? (
              <Salary form={answersForm} />
            ) : (
              <p className="text-sm text-amber-700 dark:text-amber-400">
                Expected salary is in answers.yaml, which does not load.{' '}
                <button type="button" className={LINK} onClick={() => show('fixed-answers')}>
                  Fix it
                </button>
              </p>
            )}
          </FieldGroup>
        </FileSection>
      )}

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

      <details ref={more}>
        <summary className="cursor-pointer rounded-md py-1 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <span className="font-medium">More</span>
          <span className="text-muted-foreground">: other form answers, address, cover letter style</span>
        </summary>
        <div className="mt-4 space-y-6">
          <div id="fixed-answers">
            <FileSection title="Other answers for forms" description="Used whenever a form asks. A question with no answer here is asked of you." broken={!answers} {...section('answers')}>
              <FixedAnswers form={answersForm} />
            </FileSection>
          </div>
          {loads && (
            <FileSection title="Address and education" description="Some forms ask for them. What is left empty is asked of you." {...section('address')}>
              <FieldGroup className="grid gap-4 sm:grid-cols-2">
                {ADDRESS.map(([part, label, auto]) => (
                  <Field key={part} className={part === 'street' ? 'sm:col-span-2' : undefined}>
                    <FieldLabel htmlFor={`p-address-${part}`}>{label}</FieldLabel>
                    <Input
                      id={`p-address-${part}`}
                      autoComplete={auto}
                      list={part === 'country' ? COUNTRY_LIST : undefined}
                      value={d.personal.address[part]}
                      onChange={(e) => form.set('personal', { ...d.personal, address: { ...d.personal.address, [part]: e.target.value } })}
                    />
                    {part === 'country' && <CountryList />}
                  </Field>
                ))}
                <Field className="sm:col-span-2">
                  <FieldLabel htmlFor="p-education">Highest degree</FieldLabel>
                  <LongInput id="p-education" placeholder="e.g. Bachelor's degree in your field" value={d.education_level} onChange={(value) => form.set('education_level', value)} />
                </Field>
              </FieldGroup>
            </FileSection>
          )}
          <Section title="Cover letter style" description="Every cover letter follows this. Empty: jobbot decides." locked={asText !== null}>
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
        </div>
      </details>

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

const SALARY = ['salary expectation', 'expected salary', 'desired salary']

/** The fixed answer about salary, as a field of its own. */
function Salary({ form }: { form: AnswersForm }) {
  const rules = form.draft?.answers ?? []
  const at = salaryRule(rules)
  const change = (answer: string) =>
    form.set('answers', at < 0 ? [...rules, { match: SALARY, answer }] : rules.map((rule, i) => (i === at ? { ...rule, answer } : rule)))
  return (
    <Field>
      <FieldLabel htmlFor="p-salary">Expected salary</FieldLabel>
      <LongInput id="p-salary" placeholder="As forms expect it. Empty: you are asked each time" value={rules[at]?.answer ?? ''} onChange={change} />
    </Field>
  )
}

type ProfileForm = ReturnType<typeof useConfigForm<ProfileValues, (typeof KEYS)[number]>>

/** Says a field is required, until it is filled in. */
const Required = ({ value }: { value: string }) => (value.trim() ? null : <span className="text-xs font-normal text-muted-foreground"> required</span>)

/** One contact detail. Leaving the field checks what it looks like; that is a hint only, it can still be saved. */
function ContactField({ form, contact: { key, label, looksRight, hint, required, ...input } }: { form: ProfileForm; contact: Contact }) {
  const [editing, setEditing] = useState(false)
  const value = form.draft?.personal[key] ?? ''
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
        aria-invalid={form.invalid(`personal.${key}`) || undefined}
        aria-describedby={odd ? `p-${key}-hint` : undefined}
        value={value}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => form.draft && form.set('personal', { ...form.draft.personal, [key]: e.target.value })}
      />
      {odd && (
        <p id={`p-${key}-hint`} className="text-sm text-amber-700 dark:text-amber-400">
          {hint}
        </p>
      )}
      <Problems errors={form.problemsAt(`personal.${key}`)} />
    </Field>
  )
}

/** One field for the phone, typed as people write it; the profile keeps the country code apart, as many forms ask for it. */
function PhoneField({ form }: { form: ProfileForm }) {
  const [typed, setTyped] = useState<string | null>(null) // as typed, while in the field
  const { phone_country_code = '', phone = '' } = form.draft?.personal ?? {}
  const noCode = typed === null && phone.trim() !== '' && !phone_country_code.trim()
  const invalid = form.invalid('personal.phone') || form.invalid('personal.phone_country_code')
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
          if (form.draft) form.set('personal', { ...form.draft.personal, ...splitPhone(e.target.value) })
        }}
      />
      {noCode && (
        <p id="p-phone-hint" className="text-sm text-amber-700 dark:text-amber-400">
          Start with your country code, such as +44.
        </p>
      )}
      <Problems errors={[...form.problemsAt('personal.phone_country_code'), ...form.problemsAt('personal.phone')]} />
    </Field>
  )
}

/** The value of a fact, and how to change it. */
function factField(form: ProfileForm, group: FactKey, name: string) {
  const facts = form.draft?.[group] ?? {}
  return { value: facts[name] ?? '', onChange: (value: string) => form.set(group, { ...facts, [name]: value }) }
}

/** Yes or no, the only answers jobbot can give on a form; anything else in the file is shown to be replaced. */
function Sponsorship({ form }: { form: ProfileForm }) {
  const { value, onChange } = factField(form, 'work_authorization', 'sponsorship_needed')
  const answer = value.trim().toLowerCase()
  const other = answer !== '' && answer !== 'yes' && answer !== 'no'
  return (
    <Field>
      <FieldLabel htmlFor="p-sponsorship">
        Needs visa sponsorship <Required value={answer} />
      </FieldLabel>
      <Select value={other ? '' : answer || 'unset'} onValueChange={(v) => onChange(v === 'unset' ? '' : v)}>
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
