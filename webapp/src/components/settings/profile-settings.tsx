import { PlusIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { AnswersValues, FieldProblem, ProfileValues } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { ANSWER_KEYS, FixedAnswers, answerProblems } from './fixed-answers'
import { LongInput, Problems, SaveBar, Section, TagInput, useConfigForm } from './form-kit'

const KEYS = ['personal', 'work_authorization', 'availability', 'education_level', 'skills_boundary', 'resume_facts'] as const

interface Contact {
  key: Exclude<keyof ProfileValues['personal'], 'address'>
  label: string
  placeholder?: string
  type?: 'email' | 'tel' | 'url'
  autoComplete?: string
  looksRight?: RegExp // what a filled-in value should look like; `hint` says so when it does not
  hint?: string
  required?: string // the steps that use it: set, it must be filled in before they run
}

const CONTACT: Contact[] = [
  { key: 'first_name', label: 'First name', autoComplete: 'given-name', required: 'CVs, cover letters, scoring and applying' },
  { key: 'last_name', label: 'Last name', autoComplete: 'family-name', required: 'CVs, cover letters, scoring and applying' },
  {
    key: 'email',
    label: 'Email',
    placeholder: 'you@example.com',
    type: 'email',
    autoComplete: 'email',
    looksRight: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    hint: 'This does not look like an email address.',
    required: 'CVs and applying',
  },
  {
    key: 'phone_country_code',
    label: 'Phone country code',
    placeholder: '+44',
    type: 'tel',
    autoComplete: 'tel-country-code',
    looksRight: /^\+\d{1,3}$/,
    hint: 'A + and 1 to 3 digits, such as +44.',
    required: 'applying',
  },
  { key: 'phone', label: 'Phone number', placeholder: 'without the country code', type: 'tel', autoComplete: 'tel-national', required: 'applying' },
  { key: 'location', label: 'Location', placeholder: 'Where you live', required: 'CVs, scoring and applying' },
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
  onSaved: () => void
  onOpenFile: () => void // the raw profile.yaml, when it does not load
}

export function ProfileSettings({ values, answers, onSaved, onOpenFile }: Props) {
  const rows = useMemo(() => values && toDraft(values), [values])
  const form = useConfigForm('profile.yaml', rows, [...KEYS], onSaved, toFile, nameProblems)
  const answersForm = useConfigForm('answers.yaml', answers, [...ANSWER_KEYS], onSaved, undefined, answerProblems)
  const d = form.draft
  if (!values || !d)
    return (
      <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
        <TriangleAlertIcon />
        <AlertTitle>profile.yaml does not load</AlertTitle>
        <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
          <p>Fix it in the file editor first; the form opens once it loads.</p>
          <Button size="sm" variant="outline" className="mt-2" onClick={onOpenFile}>
            Open profile.yaml
          </Button>
        </AlertDescription>
      </Alert>
    )
  const facts = d.resume_facts
  const setFacts = (change: Partial<typeof facts>) => form.set('resume_facts', { ...facts, ...change })

  return (
    <div className="space-y-6">
      <Section title="Contact" description="The header of every CV and cover letter, and the answers to contact questions on forms.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          {CONTACT.map((contact) => (
            <ContactField key={contact.key} form={form} contact={contact} />
          ))}
        </FieldGroup>
        <details className="rounded-lg border p-4" open={Object.values(d.personal.address).some((v) => v.trim()) || undefined}>
          <summary className="cursor-pointer text-sm font-medium">Address (optional)</summary>
          <p className="mt-1 text-sm text-muted-foreground">Some application forms ask for it (Workday, Breezy). Left empty, those fields are handed to you.</p>
          <FieldGroup className="mt-3 grid gap-4 sm:grid-cols-2">
            {(
              [
                ['street', 'Street', 'street-address'],
                ['city', 'City', 'address-level2'],
                ['region', 'State / region', 'address-level1'],
                ['postal_code', 'Postal code', 'postal-code'],
                ['country', 'Country', 'country-name'],
              ] as const
            ).map(([part, label, auto]) => (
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
          </FieldGroup>
        </details>
        <CountryList />
      </Section>

      <Section title="Work rights and availability" description="Scoring checks these against what a posting asks for. Work rights and the sponsorship answer are required before applying.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="p-status">Work rights</FieldLabel>
            <LongInput id="p-status" aria-describedby="p-status-about" placeholder="e.g. citizen, permanent resident, or a visa and its end date" {...factField(form, 'work_authorization', 'status')} />
            <FieldDescription id="p-status-about">For a visa: its name, subclass and expiry date, all here.</FieldDescription>
          </Field>
          <Sponsorship form={form} />
          <Field>
            <FieldLabel htmlFor="p-notice">Notice period</FieldLabel>
            <LongInput id="p-notice" placeholder="e.g. 2 weeks" {...factField(form, 'availability', 'notice_period')} />
          </Field>
          <Field className="sm:col-span-2">
            <FieldLabel htmlFor="p-education">Education</FieldLabel>
            <LongInput
              id="p-education"
              placeholder="e.g. Bachelor's degree in your field"
              value={d.education_level}
              onChange={(value) => form.set('education_level', value)}
            />
          </Field>
        </FieldGroup>
        <OtherFacts form={form} />
      </Section>

      <Section title="Your skills" description="Required before writing CVs. The skills you really have, grouped however you like. A tailored CV may add a tool the job asks for that you could pick up quickly; each one is flagged in review.">
        <Skills form={form} />
      </Section>

      <Section title="What every CV keeps" description="Each tailored CV must keep these as they are. jobbot warns when a master CV lacks one.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="p-companies">Companies</FieldLabel>
            <TagInput id="p-companies" placeholder="A company in your master CVs" value={facts.preserved_companies} onChange={(v) => setFacts({ preserved_companies: v })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-projects">Projects</FieldLabel>
            <TagInput id="p-projects" placeholder="A project in your master CVs" value={facts.preserved_projects} onChange={(v) => setFacts({ preserved_projects: v })} />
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

      {answers && <FixedAnswers form={answersForm} />}

      <SaveBar
        forms={[
          { ...form, file: 'profile.yaml' },
          { ...answersForm, file: 'answers.yaml' },
        ]}
      />
    </div>
  )
}

type ProfileForm = ReturnType<typeof useConfigForm<Draft, (typeof KEYS)[number]>>

/** One contact detail. Leaving the field checks what it looks like; that is a hint only, it can still be saved. */
function ContactField({ form, contact: { key, label, looksRight, hint, required, ...input } }: { form: ProfileForm; contact: Contact }) {
  const [editing, setEditing] = useState(false)
  const value = form.draft?.personal[key] ?? ''
  const odd = !editing && looksRight !== undefined && value.trim() !== '' && !looksRight.test(value.trim())
  return (
    <Field>
      <FieldLabel htmlFor={`p-${key}`}>
        {label}
        {required && <span className="text-xs font-normal text-muted-foreground"> required</span>}
      </FieldLabel>
      <Input
        {...input}
        id={`p-${key}`}
        aria-required={required ? true : undefined}
        aria-invalid={form.invalid(`personal.${key}`) || (required && !value.trim()) || undefined}
        aria-describedby={odd ? `p-${key}-hint` : undefined}
        value={value}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => form.draft && form.set('personal', { ...form.draft.personal, [key]: e.target.value })}
      />
      {required && !value.trim() && <p className="text-xs text-muted-foreground">Needed for {required}.</p>}
      {odd && (
        <p id={`p-${key}-hint`} className="text-sm text-amber-700 dark:text-amber-400">
          {hint}
        </p>
      )}
      <Problems errors={form.problemsAt(`personal.${key}`)} />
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
      <FieldLabel htmlFor="p-sponsorship">Needs visa sponsorship</FieldLabel>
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
      <FieldDescription>Anything else a posting may ask about, such as a security clearance or salary expectation.</FieldDescription>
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
