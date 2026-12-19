import { PlusIcon, Trash2Icon } from 'lucide-react'
import type { SearchQuery, SettingsValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { NumberInput, Problems, SaveBar, Section, TagInput, useConfigForm } from './form-kit'

const NEW_QUERY: SearchQuery = { keywords: '', location: 'Sydney, New South Wales, Australia', remote_ok: true }

export function SearchSettings({ values, onSaved }: { values: SettingsValues | null; onSaved: () => void }) {
  const form = useConfigForm('settings.yaml', values, ['search'], onSaved)
  const search = form.draft?.search
  if (!search) return null
  const set = (change: Partial<typeof search>) => form.set('search', { ...search, ...change })
  const setQuery = (i: number, change: Partial<SearchQuery>) =>
    set({ queries: search.queries.map((q, j) => (j === i ? { ...q, ...change } : q)) })

  return (
    <div className="space-y-6">
      <Section
        title="Searches"
        description="One row per job title. Sites with a search box use the keywords; boards without one must hold every keyword in the title."
      >
        <div className="space-y-2">
          <div className="hidden grid-cols-[1fr_1fr_5rem_2.25rem] gap-2 text-xs font-medium text-muted-foreground md:grid">
            <span>Keywords</span>
            <span>Location</span>
            <span>Remote</span>
          </div>
          {search.queries.map((query, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-lg border p-2 md:grid md:grid-cols-[1fr_1fr_5rem_2.25rem] md:items-center md:border-0 md:p-0">
              <Input aria-label="Keywords" placeholder="e.g. Backend Engineer" value={query.keywords} onChange={(e) => setQuery(i, { keywords: e.target.value })} />
              <Input aria-label="Location" value={query.location} onChange={(e) => setQuery(i, { location: e.target.value })} />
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
        <FieldGroup className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="max-age">Posted within (days)</FieldLabel>
            <NumberInput id="max-age" min={1} value={search.max_age_days} onChange={(v) => set({ max_age_days: v })} />
            <Problems errors={form.problemsAt('search.max_age_days')} />
          </Field>
          <Field>
            <FieldLabel htmlFor="max-per">At most per search</FieldLabel>
            <NumberInput id="max-per" min={1} value={search.max_per_query} onChange={(v) => set({ max_per_query: v })} />
            <Problems errors={form.problemsAt('search.max_per_query')} />
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Leave out" description="Postings are dropped when any of these appear (not case-sensitive, part of a word counts).">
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
            <TagInput
              id="ex-terms"
              placeholder="e.g. security clearance"
              value={search.exclude_description_terms}
              onChange={(v) => set({ exclude_description_terms: v })}
            />
          </Field>
        </FieldGroup>
      </Section>

      <Section title="Location" description="A posting passes when its location is empty or remote, or holds an accepted place and no rejected one.">
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="loc-accept">Accept</FieldLabel>
            <TagInput
              id="loc-accept"
              placeholder="e.g. Sydney"
              value={search.location.accept_patterns}
              onChange={(v) => set({ location: { ...search.location, accept_patterns: v } })}
            />
            <FieldDescription>Empty accepts everywhere.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="loc-reject">Reject</FieldLabel>
            <TagInput
              id="loc-reject"
              placeholder="e.g. Melbourne"
              value={search.location.reject_patterns}
              onChange={(v) => set({ location: { ...search.location, reject_patterns: v } })}
            />
          </Field>
        </FieldGroup>
      </Section>

      <SaveBar forms={[{ ...form, file: 'settings.yaml' }]} />
    </div>
  )
}
