import { PlusIcon, Trash2Icon } from 'lucide-react'
import type { Board, EmployersValues, SettingsValues, SitesValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Problems, SaveBar, Section, TagInput, useConfigForm } from './form-kit'

const PLATFORMS: { id: string; title: string; description: string }[] = [
  { id: 'linkedin', title: 'LinkedIn', description: 'Public job search, no sign-in needed to find jobs.' },
  { id: 'jobspy', title: 'Indeed', description: 'Indeed Australia through JobSpy.' },
  { id: 'ats_boards', title: 'Company boards', description: 'The Greenhouse, Lever and Ashby boards listed below.' },
  { id: 'workday', title: 'Workday', description: 'The Workday career sites listed below.' },
  { id: 'smartextract', title: 'Career pages', description: 'Any careers page listed below, read by the model.' },
  { id: 'seek', title: 'SEEK', description: 'Blocked by Cloudflare for automated browsers: finds nothing yet.' },
]

const BOARDS: { id: 'greenhouse' | 'lever' | 'ashby'; title: string; hint: string }[] = [
  { id: 'greenhouse', title: 'Greenhouse', hint: 'board token, as in boards.greenhouse.io/<token>' },
  { id: 'lever', title: 'Lever', hint: 'company, as in jobs.lever.co/<company>' },
  { id: 'ashby', title: 'Ashby', hint: 'board name, as in jobs.ashbyhq.com/<name>' },
]

// A board without a display name is written as its bare slug, as people write it by hand.
const boardsToFile = (key: string, value: unknown) =>
  ['greenhouse', 'lever', 'ashby'].includes(key) ? (value as Board[]).map((b) => (b.name ? b : b.slug)) : value

interface Props {
  settings: SettingsValues | null
  employers: EmployersValues | null
  sites: SitesValues | null
  onSaved: () => void
}

export function SourcesSettings({ settings, employers, sites, onSaved }: Props) {
  const platformsForm = useConfigForm('settings.yaml', settings, ['platforms'], onSaved)
  const employersForm = useConfigForm('employers.yaml', employers, ['greenhouse', 'lever', 'ashby', 'workday', 'career_pages'], onSaved, boardsToFile)
  const sitesForm = useConfigForm('sites.yaml', sites, ['blocked', 'manual_only'], onSaved)
  const platforms = platformsForm.draft?.platforms
  const e = employersForm.draft
  const s = sitesForm.draft

  return (
    <div className="space-y-6">
      {platforms && (
        <Section title="Where to look" description="Which sources a run searches. How each job is applied to is chosen from its apply link.">
          <FieldGroup className="gap-4">
            {PLATFORMS.map((p) => (
              <Field key={p.id} orientation="horizontal">
                <FieldContent>
                  <FieldTitle>{p.title}</FieldTitle>
                  <FieldDescription>{p.description}</FieldDescription>
                </FieldContent>
                <Switch
                  checked={Boolean(platforms[p.id])}
                  onCheckedChange={(v) => platformsForm.set('platforms', { ...platforms, [p.id]: v })}
                  aria-label={p.title}
                />
              </Field>
            ))}
          </FieldGroup>
        </Section>
      )}

      {e && (
        <Section title="Companies" description="Boards searched directly on each run. Their postings are matched against your searches by title.">
          <FieldGroup>
            {BOARDS.map((b) => (
              <Field key={b.id}>
                <FieldLabel htmlFor={`board-${b.id}`}>{b.title}</FieldLabel>
                <TagInput
                  id={`board-${b.id}`}
                  placeholder={b.hint}
                  value={e[b.id].map((board) => board.slug)}
                  onChange={(slugs) =>
                    employersForm.set(
                      b.id,
                      slugs.map((slug) => e[b.id].find((board) => board.slug === slug) ?? { slug, name: '' }),
                    )
                  }
                />
                <Problems errors={employersForm.problemsAt(b.id)} />
              </Field>
            ))}

            <Field>
              <FieldLabel>Workday</FieldLabel>
              <FieldDescription>
                From a URL like <code>https://reagroup.wd3.myworkdayjobs.com/reacareers</code>: tenant <code>reagroup</code>, host{' '}
                <code>wd3</code>, site <code>reacareers</code>.
              </FieldDescription>
              <Rows
                rows={e.workday}
                columns={[
                  ['name', 'Company'],
                  ['tenant', 'Tenant'],
                  ['host', 'Host'],
                  ['site', 'Site'],
                ]}
                blank={{ name: '', tenant: '', site: '', host: 'wd3' }}
                onChange={(rows) => employersForm.set('workday', rows)}
              />
              <Problems errors={employersForm.problemsAt('workday')} />
            </Field>

            <Field>
              <FieldLabel>Career pages</FieldLabel>
              <FieldDescription>Read only when “Career pages” is on above.</FieldDescription>
              <Rows
                rows={e.career_pages}
                columns={[
                  ['name', 'Company'],
                  ['url', 'Careers page URL'],
                ]}
                blank={{ name: '', url: '' }}
                onChange={(rows) => employersForm.set('career_pages', rows)}
              />
              <Problems errors={employersForm.problemsAt('career_pages')} />
            </Field>
          </FieldGroup>
        </Section>
      )}

      {s && (
        <Section title="Sites" description="Domains jobbot must leave alone, or hand to you.">
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="blocked">Never touch</FieldLabel>
              <TagInput id="blocked" placeholder="e.g. example-recruiter.com" value={s.blocked.domains} onChange={(v) => sitesForm.set('blocked', { domains: v })} />
              <FieldDescription>Not searched and never applied to.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="manual">Apply by hand</FieldLabel>
              <TagInput id="manual" placeholder="e.g. careers.example.com" value={s.manual_only.domains} onChange={(v) => sitesForm.set('manual_only', { domains: v })} />
              <FieldDescription>Found and scored, then left for you to send (captchas, odd forms).</FieldDescription>
            </Field>
          </FieldGroup>
        </Section>
      )}

      <SaveBar
        forms={[
          { ...platformsForm, file: 'settings.yaml' },
          { ...employersForm, file: 'employers.yaml' },
          { ...sitesForm, file: 'sites.yaml' },
        ]}
      />
    </div>
  )
}

function Rows<T extends Record<string, string>>({
  rows,
  columns,
  blank,
  onChange,
}: {
  rows: T[]
  columns: [keyof T & string, string][]
  blank: T
  onChange: (rows: T[]) => void
}) {
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex gap-2">
          <div className="grid flex-1 gap-2" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
            {columns.map(([key, label]) => (
              <Input
                key={key}
                aria-label={label}
                placeholder={label}
                value={row[key]}
                onChange={(ev) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: ev.target.value } : r)))}
              />
            ))}
          </div>
          <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => onChange([...rows, { ...blank }])}>
        <PlusIcon /> Add
      </Button>
    </div>
  )
}
