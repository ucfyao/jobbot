import { PlusIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { AnswersValues, CvImported, FieldProblem, ProfileValues } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { saysSomething } from '@/lib/markdown'
import { joinPhone, type Phone, splitPhone } from '@/lib/phone'
import { YourCv } from './cv-list'
import { ANSWER_KEYS, type AnswersForm, FixedAnswers, answerProblems, salaryRule } from './fixed-answers'
import { LongInput, Problems, SaveBar, Section, TagInput, useConfigForm } from './form-kit'
import { useTextFile } from './use-text-file'

const KEYS = ['personal', 'work_authorization', 'availability', 'education_level', 'skills_boundary', 'resume_facts'] as const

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

// Facts a posting's requirements may hinge on. The common ones get a field; anything else is a row.
type FactKey = 'work_authorization' | 'availability'
const KNOWN: Record<FactKey, string[]> = {
  work_authorization: ['status', 'sponsorship_needed'],
  availability: ['notice_period'],
}

// Facts and skill groups are edited as rows: in an object, a name typed past an existing one ("backend" on the
// way to "backend_extra") would replace that entry. `field` marks the rows that have a labelled field.
type FactRow = { name: string; value: string; field: boolean }
type SkillRow = { name: string; value: string[] }
type Draft = Omit<ProfileValues, FactKey | 'skills_boundary'> & Record<FactKey, FactRow[]> & { skills_boundary: SkillRow[] }

const factRows = (group: FactKey, facts: Record<string, string>): FactRow[] => {
  const fields = KNOWN[group]
  return [
    ...Object.entries(facts).map(([name, value]) => ({ name, value, field: fields.includes(name) })),
    ...fields.filter((key) => !(key in facts)).map((name) => ({ name, value: '', field: true })),
  ]
}

const toDraft = (v: ProfileValues): Draft => ({
  ...v,
  work_authorization: factRows('work_authorization', v.work_authorization),
  availability: factRows('availability', v.availability),
  skills_boundary: Object.entries(v.skills_boundary).map(([name, value]) => ({ name, value })),
})

const ROWS = ['work_authorization', 'availability', 'skills_boundary'] as const

/** Rows back to the file's shape, without unnamed rows and emptied fields. */
const toFile = (key: string, value: unknown) =>
  (ROWS as readonly string[]).includes(key)
    ? Object.fromEntries(
        (value as (FactRow | SkillRow)[])
          .filter((row) => row.name.trim() && !('field' in row && row.field && !row.value.trim()))
          .map((row) => [row.name.trim(), row.value]),
      )
    : value

/** What is wrong with the name of row `i`: used twice, or missing while the row holds something. */
function nameProblem(rows: (FactRow | SkillRow)[], i: number): string | null {
  const name = rows[i].name.trim()
  if (!name) return rows[i].value.length > 0 ? 'Give this row a name' : null
  if ('field' in rows[i] && (rows[i] as FactRow).field) return null // the row that repeats its name is the one to change
  const taken = rows.some((row, j) => j !== i && row.name.trim() === name)
  return taken ? `"${name}" is already used` : null
}

const nameProblems = (draft: Pick<Draft, (typeof ROWS)[number]>): FieldProblem[] =>
  ROWS.flatMap((key) =>
    draft[key].flatMap((_, i) => {
      const message = nameProblem(draft[key], i)
      return message ? [{ loc: `${key}#${i}`, message, line: null }] : []
    }),
  )

interface Props {
  values: ProfileValues | null
  answers: AnswersValues | null
  cvs: string[] // "masters/main.md", …
  onSaved: () => void
  onOpenFile: () => void // the raw profile.yaml, when it does not load
}

export function ProfileSettings({ values, answers, cvs, onSaved, onOpenFile }: Props) {
  const rows = useMemo(() => values && toDraft(values), [values])
  const form = useConfigForm('profile.yaml', rows, [...KEYS], onSaved, toFile, nameProblems)
  const answersForm = useConfigForm('answers.yaml', answers, [...ANSWER_KEYS], onSaved, undefined, answerProblems)
  const wants = useTextFile('preferences.md', 'the work you want', onSaved)
  const [filled, setFilled] = useState(0) // contact details taken from a CV, not saved yet
  const latest = useRef(form) // reading a CV takes a while: fill in what is still empty when it is done
  latest.current = form
  const more = useRef<HTMLDetailsElement>(null)
  const stuck = form.problems.length + answersForm.problems.length > 0
  useEffect(() => {
    if (stuck && more.current) more.current.open = true // a field to fix may be in there
  }, [stuck])

  function fillContact(contact: CvImported['contact']) {
    const personal = latest.current.draft?.personal
    if (!personal) return
    const given = { ...contact }
    if (personal.phone.trim() || personal.phone_country_code.trim()) {
      delete given.phone // a number and its code belong together
      delete given.phone_country_code
    }
    const empty = Object.entries(given).filter(([key, value]) => value && !personal[key as Contact['key'] | keyof Phone].trim())
    if (empty.length === 0) return
    latest.current.set('personal', { ...personal, ...Object.fromEntries(empty) })
    setFilled(empty.filter(([key]) => key !== 'phone_country_code').length) // the phone is one field
  }

  const d = form.draft
  if (!values || !d)
    return (
      <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
        <TriangleAlertIcon />
        <AlertTitle>Your details do not load</AlertTitle>
        <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
          <p>Fix profile.yaml in the file editor first; this page opens once it loads.</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={onOpenFile}>
            Open profile.yaml
          </Button>
        </AlertDescription>
      </Alert>
    )
  const facts = d.resume_facts
  const setFacts = (change: Partial<typeof facts>) => form.set('resume_facts', { ...facts, ...change })
  const status = factField(form, 'work_authorization', 'status')
  const sponsorship = factField(form, 'work_authorization', 'sponsorship_needed').value.trim().toLowerCase()

  // The same facts the server asks for before a run (facts/readiness.py), as the page stands now.
  const needed: [boolean, string, string][] = [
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
  const left = needed.filter(([missing]) => missing)

  return (
    <div className="space-y-6">
      {left.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Still needed:{' '}
          {left.map(([, label, id], i) => (
            <span key={id}>
              {i > 0 && ', '}
              <button type="button" className="cursor-pointer rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => show(id)}>
                {label}
              </button>
            </span>
          ))}
        </p>
      )}

      <YourCv files={cvs} onSaved={onSaved} onContact={fillContact} />

      <Section title="Contact" description="The header of every CV and cover letter, and the answers to contact questions on forms.">
        {filled > 0 && form.dirty && (
          <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
            Filled in {filled} {filled === 1 ? 'detail' : 'details'} from your CV. Check them, then save.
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
      </Section>

      <Section title="For application forms" description="Your own words: jobbot never reads these from your CV, and never guesses them.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="p-status">
              Work rights <Required />
            </FieldLabel>
            <LongInput id="p-status" placeholder="e.g. citizen, permanent resident, or a visa with its subclass and end date" {...status} />
          </Field>
          <Sponsorship form={form} />
          <Field>
            <FieldLabel htmlFor="p-notice">Notice period</FieldLabel>
            <LongInput id="p-notice" placeholder="e.g. 2 weeks" {...factField(form, 'availability', 'notice_period')} />
          </Field>
          {answers && <Salary form={answersForm} />}
        </FieldGroup>
      </Section>

      <Section title="The work you want" description="Every posting is scored against this.">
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
        <summary className="cursor-pointer rounded-md py-1 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">More (optional)</summary>
        <div className="mt-4 space-y-6">
          {answers && <FixedAnswers form={answersForm} />}
          <Section title="Address and other facts" description="Some forms ask for them. What is left empty is asked of you.">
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
                </Field>
              ))}
              <Field className="sm:col-span-2">
                <FieldLabel htmlFor="p-education">Highest degree</FieldLabel>
                <LongInput id="p-education" placeholder="e.g. Bachelor's degree in your field" value={d.education_level} onChange={(value) => form.set('education_level', value)} />
              </Field>
            </FieldGroup>
            <CountryList />
            <OtherFacts form={form} />
          </Section>
          <Section title="Skills your CV leaves out" description="The skills in your CVs count already. Add others you really have, in groups of your own.">
            <Skills form={form} />
          </Section>
          <Section title="What every CV keeps" description="Each tailored CV must keep these, whatever the job. Every CV above must hold them too.">
            <FieldGroup className="grid gap-4 sm:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="p-companies">Companies</FieldLabel>
                <TagInput id="p-companies" placeholder="A company in your CVs" value={facts.preserved_companies} onChange={(v) => setFacts({ preserved_companies: v })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="p-projects">Projects</FieldLabel>
                <TagInput id="p-projects" placeholder="A project in your CVs" value={facts.preserved_projects} onChange={(v) => setFacts({ preserved_projects: v })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="p-school">School</FieldLabel>
                <Input id="p-school" placeholder="Your school or university" value={facts.preserved_school} onChange={(e) => setFacts({ preserved_school: e.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="p-metrics">Numbers that never change</FieldLabel>
                <TagInput id="p-metrics" placeholder="A number from your CV, e.g. 30%" value={facts.real_metrics} onChange={(v) => setFacts({ real_metrics: v })} />
              </Field>
            </FieldGroup>
          </Section>
        </div>
      </details>

      <SaveBar forms={[{ ...form, file: 'profile.yaml' }, { ...answersForm, file: 'answers.yaml' }, wants]} />
    </div>
  )
}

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
    form.set('answers', at < 0 ? [...rules, { match: SALARY, answer, sensitive: true }] : rules.map((rule, i) => (i === at ? { ...rule, answer } : rule)))
  return (
    <Field>
      <FieldLabel htmlFor="p-salary">Expected salary</FieldLabel>
      <LongInput id="p-salary" placeholder="As forms expect it. Empty: you are asked each time" value={rules[at]?.answer ?? ''} onChange={change} />
    </Field>
  )
}

type ProfileForm = ReturnType<typeof useConfigForm<Draft, (typeof KEYS)[number]>>

const Required = () => <span className="text-xs font-normal text-muted-foreground"> required</span>

/** One contact detail. Leaving the field checks what it looks like; that is a hint only, it can still be saved. */
function ContactField({ form, contact: { key, label, looksRight, hint, required, ...input } }: { form: ProfileForm; contact: Contact }) {
  const [editing, setEditing] = useState(false)
  const value = form.draft?.personal[key] ?? ''
  const odd = !editing && looksRight !== undefined && value.trim() !== '' && !looksRight.test(value.trim())
  return (
    <Field>
      <FieldLabel htmlFor={`p-${key}`}>
        {label}
        {required && <Required />}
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
        Phone <Required />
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

/** The value of a fact that has a field, and how to change it; an emptied one leaves the file. */
function factField(form: ProfileForm, group: FactKey, name: string) {
  const rows = form.draft?.[group] ?? []
  const mine = (row: FactRow) => row.field && row.name === name
  return {
    value: rows.find(mine)?.value ?? '',
    onChange: (value: string) => form.set(group, rows.map((row) => (mine(row) ? { ...row, value } : row))),
  }
}

/** Yes or no, the only answers jobbot can give on a form; anything else in the file is shown to be replaced. */
function Sponsorship({ form }: { form: ProfileForm }) {
  const { value, onChange } = factField(form, 'work_authorization', 'sponsorship_needed')
  const answer = value.trim().toLowerCase()
  const other = answer !== '' && answer !== 'yes' && answer !== 'no'
  return (
    <Field>
      <FieldLabel htmlFor="p-sponsorship">
        Needs visa sponsorship <Required />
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

/** Fact keys the form has no field for, as name / value rows (new ones go in work_authorization). */
function OtherFacts({ form }: { form: ProfileForm }) {
  const d = form.draft
  if (!d) return null
  const groups = ['work_authorization', 'availability'] as const
  const change = (group: FactKey, i: number, to: Partial<FactRow>) => form.set(group, d[group].map((row, j) => (j === i ? { ...row, ...to } : row)))
  return (
    <Field>
      <FieldLabel>Other facts</FieldLabel>
      <FieldDescription>Anything else a posting may ask about, such as a security clearance or a driving licence.</FieldDescription>
      {groups.flatMap((group) =>
        d[group].map((row, i) => {
          if (row.field) return null
          const problem = nameProblem(d[group], i)
          return (
            <div key={`${group}-${i}`} className="space-y-1">
              <div className="grid gap-2 sm:grid-cols-[11rem_1fr_2.25rem] sm:items-start">
                <Input
                  aria-label="Fact"
                  placeholder="e.g. driving licence"
                  aria-invalid={problem !== null || undefined}
                  value={row.name}
                  onChange={(e) => change(group, i, { name: e.target.value })}
                />
                <LongInput aria-label="Value" placeholder="e.g. Full, clean" value={row.value} onChange={(value) => change(group, i, { value })} />
                <Button variant="ghost" size="icon" aria-label={`Remove ${row.name || 'fact'}`} onClick={() => form.set(group, d[group].filter((_, j) => j !== i))}>
                  <Trash2Icon />
                </Button>
              </div>
              {problem && <Problems errors={[{ message: problem }]} />}
            </div>
          )
        }),
      )}
      <div>
        <Button
          variant="outline"
          size="sm"
          disabled={d.work_authorization.some((row) => !row.name)}
          onClick={() => form.set('work_authorization', [...d.work_authorization, { name: '', value: '', field: false }])}
        >
          <PlusIcon /> Add a fact
        </Button>
      </div>
    </Field>
  )
}

/** skills_boundary: one row per group, its name and its skills. */
function Skills({ form }: { form: ProfileForm }) {
  const rows = form.draft?.skills_boundary ?? []
  const write = (next: SkillRow[]) => form.set('skills_boundary', next)
  const change = (i: number, to: Partial<SkillRow>) => write(rows.map((row, j) => (j === i ? { ...row, ...to } : row)))
  return (
    <div className="space-y-3">
      {rows.map((row, i) => {
        const problem = nameProblem(rows, i)
        return (
          <div key={i} className="space-y-1">
            <div className="grid gap-2 sm:grid-cols-[11rem_1fr_2.25rem] sm:items-start">
              <Input
                aria-label="Group"
                placeholder="e.g. languages"
                aria-invalid={problem !== null || undefined}
                value={row.name}
                onChange={(e) => change(i, { name: e.target.value })}
              />
              <TagInput
                placeholder="Skills, separated by commas"
                invalid={form.invalid(`skills_boundary.${row.name}`)}
                value={row.value}
                onChange={(value) => change(i, { value })}
              />
              <Button variant="ghost" size="icon" aria-label={`Remove ${row.name || 'group'}`} onClick={() => write(rows.filter((_, j) => j !== i))}>
                <Trash2Icon />
              </Button>
            </div>
            {problem && <Problems errors={[{ message: problem }]} />}
          </div>
        )
      })}
      <Button variant="outline" size="sm" disabled={rows.some((row) => !row.name)} onClick={() => write([...rows, { name: '', value: [] }])}>
        <PlusIcon /> Add a group
      </Button>
      <Problems errors={form.problemsAt('skills_boundary')} />
    </div>
  )
}
