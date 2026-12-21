import { PlusIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { Board, EmployersValues, Overview, SearchQuery, SettingsValues } from '@/api/types'
import { CallsRow, More, NumberRow, Row, TextSave } from '@/components/run/run-fields'
import { Problems, Rows, TagInput } from '@/components/settings/form-kit'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { RunConfig } from '@/hooks/useRunConfig'

// SEEK stays out: it is blocked for automated browsers and finds nothing (settings.yaml can still turn it on).
export const SITES: { id: string; title: string; description: string }[] = [
  { id: 'linkedin', title: 'LinkedIn', description: 'Public search, no sign-in' },
  { id: 'jobspy', title: 'Indeed', description: 'Indeed Australia' },
  { id: 'ats_boards', title: 'Company boards', description: 'Greenhouse, Lever, Ashby' },
  { id: 'workday', title: 'Workday', description: 'Workday career sites' },
  { id: 'smartextract', title: 'Career pages', description: 'Any other, read by the model' },
]

const BOARDS: { id: 'greenhouse' | 'lever' | 'ashby'; title: string; hint: string }[] = [
  { id: 'greenhouse', title: 'Greenhouse', hint: 'board token, as in boards.greenhouse.io/<token>' },
  { id: 'lever', title: 'Lever', hint: 'company, as in jobs.lever.co/<company>' },
  { id: 'ashby', title: 'Ashby', hint: 'board name, as in jobs.ashbyhq.com/<name>' },
]

interface Props {
  config: RunConfig
  settings: SettingsValues
  overview: Overview | null
}

export function FindPane({ config, settings, overview }: Props) {
  const { search, platforms } = settings
  const employers = config.view?.employers ?? null
  const sites = config.view?.sites ?? null
  const save = (path: string, value: unknown) => config.save('settings.yaml', path, value)
  const places = [...new Set(search.queries.filter((q) => q.enabled).flatMap((q) => q.location.split(',').map((p) => p.trim())).filter(Boolean))]
  const lists = (title: string, path: string, value: string[], placeholder: string, hint?: string) => (
    <Row title={title} hint={hint} wide errors={config.problemsAt(path)}>
      <TagInput aria-label={title} placeholder={placeholder} value={value} onChange={(v) => save(path, v)} />
    </Row>
  )

  return (
    <div className="divide-y">
      <Searches config={config} queries={search.queries} />
      <Row title="Sites" wide errors={config.problemsAt('platforms')}>
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {SITES.map((site) => (
            <Label key={site.id} className="min-h-10 cursor-pointer gap-3 font-normal">
              <Checkbox checked={Boolean(platforms[site.id])} onCheckedChange={(on) => save(`platforms.${site.id}`, on === true)} />
              <span>
                {site.title}
                <span className="block text-xs text-muted-foreground">{site.description}</span>
              </span>
            </Label>
          ))}
        </div>
      </Row>
      <NumberRow config={config} path="search.max_age_days" value={search.max_age_days} title="Posted within" hint="LinkedIn and Indeed only" options={[1, 3, 7, 14, 30]} min={1} max={90} text={(n) => (n === 1 ? 'Last day' : `Last ${n} days`)} />
      <NumberRow config={config} path="search.max_per_query" value={search.max_per_query} title="Postings per search" hint="On each site" options={[25, 50, 100]} min={1} max={500} text={(n) => `Up to ${n}`} />
      {employers && <Companies config={config} employers={employers} platforms={platforms} />}
      <More>
        {lists('Leave out titles with', 'search.exclude_titles', search.exclude_titles, 'e.g. intern')}
        {lists('Leave out companies', 'search.exclude_companies', search.exclude_companies, 'e.g. Acme Recruitment')}
        {lists('Leave out descriptions with', 'search.exclude_description_terms', search.exclude_description_terms, 'e.g. security clearance')}
        {lists('Places to keep', 'search.location.accept_patterns', search.location.accept_patterns, places.length ? `From your searches: ${places.join(', ')}` : 'e.g. Sydney', 'Empty: the places your searches name. Remote and unlisted places always pass.')}
        {lists('Places to drop', 'search.location.reject_patterns', search.location.reject_patterns, 'e.g. Melbourne')}
        {sites && (
          <Row title="Blocked sites" hint="Never searched and never applied to" wide errors={config.problemsAt('blocked')}>
            <TagInput aria-label="Blocked sites" placeholder="e.g. example-recruiter.com" value={sites.blocked.domains} onChange={(v) => config.save('sites.yaml', 'blocked.domains', v)} />
          </Row>
        )}
        <CallsRow config={config} settings={settings} overview={overview} stage="discover" title="Model calls a day to find" />
        <CallsRow config={config} settings={settings} overview={overview} stage="enrich" title="Model calls a day to read" />
      </More>
    </div>
  )
}

function Searches({ config, queries }: { config: RunConfig; queries: SearchQuery[] }) {
  const [title, setTitle] = useState('')
  const [place, setPlace] = useState<string | null>(null) // null: the place of the last search
  const where = place ?? queries.at(-1)?.location ?? ''
  const save = (next: SearchQuery[]) => config.save('settings.yaml', 'search.queries', next)
  const change = (i: number, part: Partial<SearchQuery>) => save(queries.map((q, j) => (j === i ? { ...q, ...part } : q)))

  function add() {
    if (!title.trim()) return
    save([...queries, { keywords: title.trim(), location: where.trim(), remote_ok: true, enabled: true }])
    setTitle('')
    setPlace(null)
  }

  function remove(i: number) {
    save(queries.filter((_, j) => j !== i))
    toast(`Deleted “${queries[i].keywords}”`, { duration: 8000, action: { label: 'Undo', onClick: () => save(queries) } })
  }

  return (
    <Row title="Searches" hint="Untick one to keep it without searching for it." wide errors={config.problemsAt('search.queries')}>
      <ul className="space-y-2">
        {queries.map((query, i) => (
          <li key={i} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto_auto]">
            <Checkbox checked={query.enabled} onCheckedChange={(on) => change(i, { enabled: on === true })} aria-label={`Search for ${query.keywords}`} />
            <TextSave label="Job title" value={query.keywords} required onSave={(keywords) => change(i, { keywords })} />
            <TextSave label="Place" value={query.location} placeholder="Place" className="max-sm:col-start-2 max-sm:row-start-2" onSave={(location) => change(i, { location })} />
            <Label className="gap-1.5 text-xs font-normal text-muted-foreground max-sm:col-start-3 max-sm:row-start-2">
              <Checkbox checked={query.remote_ok} onCheckedChange={(on) => change(i, { remote_ok: on === true })} /> Remote
            </Label>
            <Button variant="ghost" size="icon-sm" className="max-sm:col-start-3 max-sm:row-start-1 max-sm:justify-self-end" aria-label={`Delete the search ${query.keywords}`} onClick={() => remove(i)}>
              <Trash2Icon />
            </Button>
          </li>
        ))}
      </ul>
      <form
        className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:pl-6"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <Input aria-label="New search: job title" placeholder="Add a job title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <Input aria-label="New search: place" placeholder="Place" value={where} onChange={(e) => setPlace(e.target.value)} />
        <Button type="submit" variant="outline" disabled={!title.trim()}>
          <PlusIcon /> Add
        </Button>
      </form>
    </Row>
  )
}

/** The companies searched directly, for the sites that are on. */
function Companies({ config, employers, platforms }: { config: RunConfig; employers: EmployersValues; platforms: Record<string, boolean> }) {
  const [shown, setShown] = useState(false)
  const count = BOARDS.reduce((n, b) => n + employers[b.id].length, 0) + employers.workday.length + employers.career_pages.length
  const saveBoards = (id: 'greenhouse' | 'lever' | 'ashby', slugs: string[]) => {
    const boards: Board[] = slugs.map((slug) => employers[id].find((b) => b.slug === slug) ?? { slug, name: '' })
    // A board without a display name is written as its bare slug, as people write it by hand.
    config.save('employers.yaml', id, boards, boards.map((b) => (b.name ? b : b.slug)))
  }
  const off = (id: string) => !platforms[id] && <FieldDescription>Not searched: the site is off above.</FieldDescription>
  return (
    <>
      <Row title="Companies you follow" hint="Their own job boards and career pages">
        <Button variant="outline" className="w-full" aria-expanded={shown} onClick={() => setShown(!shown)}>
          {shown ? 'Done' : `Edit ${count}`}
        </Button>
      </Row>
      {shown && (
        <div className="space-y-5 py-4">
          {BOARDS.map((b) => (
            <Field key={b.id}>
              <FieldLabel htmlFor={`board-${b.id}`}>{b.title}</FieldLabel>
              <TagInput id={`board-${b.id}`} placeholder={b.hint} value={employers[b.id].map((board) => board.slug)} onChange={(slugs) => saveBoards(b.id, slugs)} />
              {off('ats_boards')}
              <Problems errors={config.problemsAt(b.id)} />
            </Field>
          ))}
          <Field>
            <FieldLabel>Workday</FieldLabel>
            <FieldDescription>
              From a URL like <code>https://reagroup.wd3.myworkdayjobs.com/reacareers</code>: tenant <code>reagroup</code>, host <code>wd3</code>, site <code>reacareers</code>.
            </FieldDescription>
            <SavedRows
              rows={employers.workday}
              columns={[
                ['name', 'Company'],
                ['tenant', 'Tenant'],
                ['host', 'Host'],
                ['site', 'Site'],
              ]}
              blank={{ name: '', tenant: '', site: '', host: 'wd3' }}
              onSave={(rows) => config.save('employers.yaml', 'workday', rows)}
            />
            {off('workday')}
            <Problems errors={config.problemsAt('workday')} />
          </Field>
          <Field>
            <FieldLabel>Career pages</FieldLabel>
            <SavedRows
              rows={employers.career_pages}
              columns={[
                ['name', 'Company'],
                ['url', 'Careers page URL'],
              ]}
              blank={{ name: '', url: '' }}
              onSave={(rows) => config.save('employers.yaml', 'career_pages', rows)}
            />
            {off('smartextract')}
            <Problems errors={config.problemsAt('career_pages')} />
          </Field>
        </div>
      )}
    </>
  )
}

/** Rows saved when the focus leaves them, once every field is filled in. */
function SavedRows<T extends Record<string, string>>({ rows, columns, blank, onSave }: { rows: T[]; columns: [keyof T & string, string][]; blank: T; onSave: (rows: T[]) => void }) {
  const [draft, setDraft] = useState(rows)
  const saved = JSON.stringify(rows)
  useEffect(() => setDraft(JSON.parse(saved) as T[]), [saved])
  const unfinished = draft.some((row) => columns.some(([key]) => !row[key].trim()))

  function save(next: T[]) {
    if (JSON.stringify(next) !== saved && !next.some((row) => columns.some(([key]) => !row[key].trim()))) onSave(next)
  }

  return (
    <div onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && save(draft)}>
      <Rows
        rows={draft}
        columns={columns}
        blank={blank}
        invalid={() => false}
        onChange={(next) => {
          setDraft(next)
          if (next.length < draft.length) save(next) // a row was removed
        }}
      />
      {unfinished && <FieldDescription className="mt-2">Saved once every field is filled in.</FieldDescription>}
    </div>
  )
}
