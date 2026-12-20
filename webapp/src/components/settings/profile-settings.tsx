import { PlusIcon, Trash2Icon, TriangleAlertIcon } from 'lucide-react'
import type { ProfileValues } from '@/api/types'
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

// A fact or skill group still waiting for its name stays out of the file.
const withoutBlankKeys = (key: string, value: unknown) =>
  ['work_authorization', 'availability', 'skills_boundary'].includes(key)
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([k]) => k.trim()))
    : value

interface Props {
  values: ProfileValues | null
  onSaved: () => void
  onOpenFile: () => void // the raw profile.yaml, when it does not load
}

export function ProfileSettings({ values, onSaved, onOpenFile }: Props) {
  const form = useConfigForm('profile.yaml', values, [...KEYS], onSaved, withoutBlankKeys)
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

type ProfileForm = ReturnType<typeof useConfigForm<ProfileValues, (typeof KEYS)[number]>>

/** The known keys of one fact group as labelled fields; an emptied field leaves the file. */
function Facts({ form, name }: { form: ProfileForm; name: FactKey }) {
  const group = form.draft?.[name] ?? {}
  const setKey = (key: string, value: string) => {
    const next = { ...group }
    if (value.trim()) next[key] = value
    else delete next[key]
    form.set(name, next)
  }
  return (
    <>
      {KNOWN[name].map(([key, label, placeholder]) => (
        <Field key={key}>
          <FieldLabel htmlFor={`p-${key}`}>{label}</FieldLabel>
          <Input id={`p-${key}`} placeholder={placeholder} value={group[key] ?? ''} onChange={(e) => setKey(key, e.target.value)} />
        </Field>
      ))}
    </>
  )
}

/** Fact keys the form has no field for, as name / value rows (kept in work_authorization). */
function OtherFacts({ form }: { form: ProfileForm }) {
  const d = form.draft
  if (!d) return null
  const known = new Set(Object.values(KNOWN).flatMap((rows) => rows.map(([key]) => key)))
  const rows: [FactKey, string, string][] = (['work_authorization', 'availability'] as const).flatMap((group) =>
    Object.entries(d[group])
      .filter(([key]) => !known.has(key))
      .map(([key, value]): [FactKey, string, string] => [group, key, value]),
  )
  const rename = (group: FactKey, from: string, to: string) =>
    form.set(group, Object.fromEntries(Object.entries(d[group]).map(([k, v]) => [k === from ? to : k, v])))
  return (
    <Field>
      <FieldLabel>Other facts</FieldLabel>
      <FieldDescription>Anything else a posting may ask about, such as a security clearance or salary expectation.</FieldDescription>
      {rows.map(([group, key, value], i) => (
        <div key={i} className="flex gap-2">
          <Input aria-label="Fact" placeholder="e.g. clearance" value={key} onChange={(e) => rename(group, key, e.target.value)} />
          <Input aria-label="Value" placeholder="e.g. Baseline" value={value} onChange={(e) => form.set(group, { ...d[group], [key]: e.target.value })} />
          <Button
            variant="ghost"
            size="icon"
            aria-label="Remove fact"
            onClick={() => form.set(group, Object.fromEntries(Object.entries(d[group]).filter(([k]) => k !== key)))}
          >
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <div>
        <Button
          variant="outline"
          size="sm"
          disabled={'' in d.work_authorization}
          onClick={() => form.set('work_authorization', { ...d.work_authorization, '': '' })}
        >
          <PlusIcon /> Add a fact
        </Button>
      </div>
    </Field>
  )
}

/** skills_boundary: one row per group, its name and its skills. */
function Skills({ form }: { form: ProfileForm }) {
  const skills = form.draft?.skills_boundary ?? {}
  const entries = Object.entries(skills)
  const write = (next: [string, string[]][]) => form.set('skills_boundary', Object.fromEntries(next))
  return (
    <div className="space-y-3">
      {entries.map(([group, items], i) => (
        <div key={i} className="grid gap-2 sm:grid-cols-[11rem_1fr_2.25rem] sm:items-start">
          <Input
            aria-label="Group"
            placeholder="e.g. languages"
            value={group}
            onChange={(e) => write(entries.map((entry, j) => (j === i ? [e.target.value, entry[1]] : entry)))}
          />
          <TagInput
            placeholder="e.g. Python, TypeScript"
            invalid={form.invalid(`skills_boundary.${group}`)}
            value={items}
            onChange={(v) => write(entries.map((entry, j) => (j === i ? [entry[0], v] : entry)))}
          />
          <Button variant="ghost" size="icon" aria-label={`Remove ${group || 'group'}`} onClick={() => write(entries.filter((_, j) => j !== i))}>
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" disabled={'' in skills} onClick={() => write([...entries, ['', []]])}>
        <PlusIcon /> Add a group
      </Button>
      <Problems errors={form.problemsAt('skills_boundary')} />
    </div>
  )
}
