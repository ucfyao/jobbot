import { PlusIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import { useMemo } from 'react'
import type { FieldProblem, ProfileValues } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Problems, SaveBar, Section, TagInput, useConfigForm } from './form-kit'

const KEYS = ['personal', 'work_authorization', 'availability', 'education_level', 'skills_boundary', 'resume_facts'] as const

const CONTACT: [keyof ProfileValues['personal'], string, string][] = [
  ['full_name', 'Full name', ''],
  ['email', 'Email', 'you@example.com'],
  ['phone', 'Phone', '+61 400 000 000'],
  ['location', 'Location', 'Sydney, NSW'],
  ['linkedin_url', 'LinkedIn', 'https://www.linkedin.com/in/…'],
  ['github_url', 'GitHub', 'https://github.com/…'],
  ['website_url', 'Website', 'https://…'],
]

// Facts a posting's requirements may hinge on. The common ones get a field; anything else is a row.
type FactKey = 'work_authorization' | 'availability'
const KNOWN: Record<FactKey, [string, string, string][]> = {
  work_authorization: [
    ['status', 'Work rights', 'e.g. Australian citizen'],
    ['sponsorship_needed', 'Needs visa sponsorship', 'yes or no'],
  ],
  availability: [['notice_period', 'Notice period', 'e.g. 2 weeks']],
}

// Facts and skill groups are edited as rows: in an object, a name typed past an existing one ("backend" on the
// way to "backend_extra") would replace that entry. `field` marks the rows that have a labelled field.
type FactRow = { name: string; value: string; field: boolean }
type SkillRow = { name: string; value: string[] }
type Draft = Omit<ProfileValues, FactKey | 'skills_boundary'> & Record<FactKey, FactRow[]> & { skills_boundary: SkillRow[] }

const factRows = (group: FactKey, facts: Record<string, string>): FactRow[] => {
  const fields = KNOWN[group].map(([key]) => key)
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
  onSaved: () => void
  onOpenFile: () => void // the raw profile.yaml, when it does not load
}

export function ProfileSettings({ values, onSaved, onOpenFile }: Props) {
  const rows = useMemo(() => values && toDraft(values), [values])
  const form = useConfigForm('profile.yaml', rows, [...KEYS], onSaved, toFile, nameProblems)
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
          {CONTACT.map(([key, label, placeholder]) => (
            <Field key={key} className={key === 'full_name' ? 'sm:col-span-2' : undefined}>
              <FieldLabel htmlFor={`p-${key}`}>{label}</FieldLabel>
              <Input
                id={`p-${key}`}
                placeholder={placeholder}
                aria-invalid={form.invalid(`personal.${key}`) || undefined}
                value={d.personal[key]}
                onChange={(e) => form.set('personal', { ...d.personal, [key]: e.target.value })}
              />
              <Problems errors={form.problemsAt(`personal.${key}`)} />
            </Field>
          ))}
        </FieldGroup>
      </Section>

      <Section title="Work rights and availability" description="Scoring checks these against what a posting asks for.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Facts form={form} name="work_authorization" />
          <Facts form={form} name="availability" />
          <Field>
            <FieldLabel htmlFor="p-education">Education</FieldLabel>
            <Input
              id="p-education"
              placeholder="e.g. Master of Information Technology"
              value={d.education_level}
              onChange={(e) => form.set('education_level', e.target.value)}
            />
          </Field>
        </FieldGroup>
        <OtherFacts form={form} />
      </Section>

      <Section title="Your skills" description="The skills you really have, grouped however you like. A tailored CV may add a tool the job asks for that you could pick up quickly; each one is flagged in review.">
        <Skills form={form} />
      </Section>

      <Section title="What every CV keeps" description="Each tailored CV must keep these as they are. jobbot warns when a master CV lacks one.">
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="p-companies">Companies</FieldLabel>
            <TagInput id="p-companies" placeholder="e.g. Acme Pty Ltd" value={facts.preserved_companies} onChange={(v) => setFacts({ preserved_companies: v })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-projects">Projects</FieldLabel>
            <TagInput id="p-projects" placeholder="e.g. Demo Project" value={facts.preserved_projects} onChange={(v) => setFacts({ preserved_projects: v })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-school">School</FieldLabel>
            <Input id="p-school" placeholder="e.g. Example University" value={facts.preserved_school} onChange={(e) => setFacts({ preserved_school: e.target.value })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="p-metrics">Numbers that never change</FieldLabel>
            <TagInput id="p-metrics" placeholder="e.g. 4,000 customers" value={facts.real_metrics} onChange={(v) => setFacts({ real_metrics: v })} />
          </Field>
        </FieldGroup>
      </Section>

      <SaveBar forms={[{ ...form, file: 'profile.yaml' }]} />
    </div>
  )
}

type ProfileForm = ReturnType<typeof useConfigForm<Draft, (typeof KEYS)[number]>>

/** The known keys of one fact group as labelled fields; an emptied field leaves the file. */
function Facts({ form, name }: { form: ProfileForm; name: FactKey }) {
  const rows = form.draft?.[name] ?? []
  return (
    <>
      {KNOWN[name].map(([key, label, placeholder]) => (
        <Field key={key}>
          <FieldLabel htmlFor={`p-${key}`}>{label}</FieldLabel>
          <Input
            id={`p-${key}`}
            placeholder={placeholder}
            value={rows.find((row) => row.field && row.name === key)?.value ?? ''}
            onChange={(e) => form.set(name, rows.map((row) => (row.field && row.name === key ? { ...row, value: e.target.value } : row)))}
          />
        </Field>
      ))}
    </>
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
              <div className="flex gap-2">
                <Input
                  aria-label="Fact"
                  placeholder="e.g. clearance"
                  aria-invalid={problem !== null || undefined}
                  value={row.name}
                  onChange={(e) => change(group, i, { name: e.target.value })}
                />
                <Input aria-label="Value" placeholder="e.g. Baseline" value={row.value} onChange={(e) => change(group, i, { value: e.target.value })} />
                <Button variant="ghost" size="icon" aria-label="Remove fact" onClick={() => form.set(group, d[group].filter((_, j) => j !== i))}>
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
                placeholder="e.g. Python, TypeScript"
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
