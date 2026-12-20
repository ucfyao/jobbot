import { PlusIcon, Trash2Icon } from 'lucide-react'
import type { Board, EmployersValues, SearchQuery, SettingsValues, SitesValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel, FieldTitle } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Problems, Rows, SaveBar, Section, TagInput, useConfigForm } from './form-kit'

const NEW_QUERY: SearchQuery = { keywords: '', location: 'Sydney, New South Wales, Australia', remote_ok: true }

// SEEK stays out: it is blocked for automated browsers and finds nothing (settings.yaml can still turn it on).
const PLATFORMS: { id: string; title: string; description: string }[] = [
  { id: 'linkedin', title: 'LinkedIn', description: 'Public job search, no sign-in needed.' },
  { id: 'jobspy', title: 'Indeed', description: 'Indeed Australia.' },
  { id: 'ats_boards', title: 'Company boards', description: 'Greenhouse, Lever and Ashby boards of the companies you list.' },
  { id: 'workday', title: 'Workday', description: 'Workday career sites of the companies you list.' },
  { id: 'smartextract', title: 'Career pages', description: 'Any other careers page you list, read by the model.' },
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

/** What to look for, where, and what to leave out. */
export function SearchSettings({ settings, employers, sites, onSaved }: Props) {
  const form = useConfigForm('settings.yaml', settings, ['search', 'platforms'], onSaved)
  const employersForm = useConfigForm('employers.yaml', employers, ['greenhouse', 'lever', 'ashby', 'workday', 'career_pages'], onSaved, boardsToFile)
  const sitesForm = useConfigForm('sites.yaml', sites, ['blocked'], onSaved)
  const d = form.draft
  const e = employersForm.draft
  if (!d) return null
  const { search, platforms } = d
  const set = (change: Partial<typeof search>) => form.set('search', { ...search, ...change })
  const setQuery = (i: number, change: Partial<SearchQuery>) => set({ queries: search.queries.map((q, j) => (j === i ? { ...q, ...change } : q)) })

  // What a source searches, shown under its switch while it is on.
  const lists: Record<string, React.ReactNode> = e
    ? {
        ats_boards: (
          <FieldGroup className="gap-4">
            {BOARDS.map((b) => (
              <Field key={b.id}>
                <FieldLabel htmlFor={`board-${b.id}`}>{b.title}</FieldLabel>
                <TagInput
                  id={`board-${b.id}`}
                  invalid={employersForm.invalid(b.id)}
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
          </FieldGroup>
        ),
        workday: (
          <Field>
            <FieldDescription>
              From a URL like <code>https://reagroup.wd3.myworkdayjobs.com/reacareers</code>: tenant <code>reagroup</code>, host <code>wd3</code>, site{' '}
              <code>reacareers</code>.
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
              invalid={(i, key) => employersForm.invalid(`workday.${i}.${key}`)}
              onChange={(rows) => employersForm.set('workday', rows)}
            />
            <Problems errors={employersForm.problemsAt('workday')} />
          </Field>
        ),
        smartextract: (
          <Field>
            <Rows
              rows={e.career_pages}
              columns={[
                ['name', 'Company'],
                ['url', 'Careers page URL'],
              ]}
              blank={{ name: '', url: '' }}
              invalid={(i, key) => employersForm.invalid(`career_pages.${i}.${key}`)}
              onChange={(rows) => employersForm.set('career_pages', rows)}
            />
            <Problems errors={employersForm.problemsAt('career_pages')} />
          </Field>
        ),
      }
    : {}

  return (
    <div className="space-y-6">
      <Section
        title="What to look for"
        description="One row per job title, with where you want to work. Postings elsewhere are left out, unless they are remote."
      >
        <div className="space-y-2">
          <div className="hidden grid-cols-[1fr_1fr_5rem_2.25rem] gap-2 text-xs font-medium text-muted-foreground md:grid">
            <span>Job title</span>
            <span>Where</span>
            <span>Remote</span>
          </div>
          {search.queries.map((query, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-lg border p-2 md:grid md:grid-cols-[1fr_1fr_5rem_2.25rem] md:items-center md:border-0 md:p-0">
              <Input
                aria-label="Job title"
                aria-invalid={form.invalid(`search.queries.${i}.keywords`) || undefined}
                placeholder="e.g. Backend Engineer"
                value={query.keywords}
                onChange={(ev) => setQuery(i, { keywords: ev.target.value })}
              />
              <Input
                aria-label="Where"
                aria-invalid={form.invalid(`search.queries.${i}.location`) || undefined}
                placeholder="e.g. Sydney, New South Wales, Australia"
                value={query.location}
                onChange={(ev) => setQuery(i, { location: ev.target.value })}
              />
              <div className="flex items-center justify-between gap-2 md:contents">
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={query.remote_ok} onCheckedChange={(v) => setQuery(i, { remote_ok: v })} aria-label="Remote is fine" />
                  <span className="md:sr-only">Remote is fine</span>
                </label>
                <Button variant="ghost" size="icon" aria-label="Remove search" onClick={() => set({ queries: search.queries.filter((_, j) => j !== i) })}>
                  <Trash2Icon />
                </Button>
              </div>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => set({ queries: [...search.queries, { ...NEW_QUERY }] })}>
            <PlusIcon /> Add search
          </Button>
          <Problems errors={form.problemsAt('search.queries')} />
        </div>
      </Section>

      <Section title="Where to look" description="The job sites a run searches, and the companies you follow directly.">
        <div className="divide-y">
          {PLATFORMS.map((p) => (
            <div key={p.id} className="space-y-3 py-3 first:pt-0 last:pb-0">
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldTitle>{p.title}</FieldTitle>
                  <FieldDescription>{p.description}</FieldDescription>
                </FieldContent>
                <Switch checked={Boolean(platforms[p.id])} onCheckedChange={(v) => form.set('platforms', { ...platforms, [p.id]: v })} aria-label={p.title} />
              </Field>
              {platforms[p.id] && lists[p.id] && <div className="border-l-2 pl-4">{lists[p.id]}</div>}
            </div>
          ))}
        </div>
      </Section>

      <Section title="Leave out" description="A posting is dropped when any of these appear in it. Not case-sensitive; part of a word counts.">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="ex-titles">Titles containing</FieldLabel>
            <TagInput id="ex-titles" placeholder="e.g. intern" value={search.exclude_titles} onChange={(v) => set({ exclude_titles: v })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-companies">Companies</FieldLabel>
            <TagInput id="ex-companies" placeholder="e.g. Acme Recruitment" value={search.exclude_companies} onChange={(v) => set({ exclude_companies: v })} />
          </Field>
          <Field>
            <FieldLabel htmlFor="ex-terms">Descriptions mentioning</FieldLabel>
            <TagInput id="ex-terms" placeholder="e.g. security clearance" value={search.exclude_description_terms} onChange={(v) => set({ exclude_description_terms: v })} />
          </Field>
          {sitesForm.draft && (
            <Field>
              <FieldLabel htmlFor="blocked">Sites</FieldLabel>
              <TagInput id="blocked" placeholder="e.g. example-recruiter.com" value={sitesForm.draft.blocked.domains} onChange={(v) => sitesForm.set('blocked', { domains: v })} />
              <FieldDescription>Never searched and never applied to.</FieldDescription>
            </Field>
          )}
        </FieldGroup>
      </Section>

      <SaveBar
        forms={[
          { ...form, file: 'settings.yaml' },
          { ...employersForm, file: 'employers.yaml' },
          { ...sitesForm, file: 'sites.yaml' },
        ]}
      />
    </div>
  )
}
