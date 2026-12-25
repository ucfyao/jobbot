import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { Board, EmployersValues, FormFile, Overview, SearchQuery, SettingsValues, Where } from '@/api/types'
import { CallsRow, More, NumberRow, Pick, Row } from '@/components/run/run-fields'
import { TextToggle } from '@/components/settings/as-text'
import { Problems, Rows, TagInput } from '@/components/settings/form-kit'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { RunConfig } from '@/hooks/useRunConfig'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { cn } from '@/lib/utils'

// SEEK stays out: it is blocked for automated browsers and finds nothing (settings.yaml can still turn it on).
export const SITES: { id: string; title: string; description: string }[] = [
  { id: 'linkedin', title: 'LinkedIn', description: 'Public search, no sign-in' },
  { id: 'jobspy', title: 'Indeed', description: 'Indeed, in the country you search' }, // its title is worked out from the country
  { id: 'ats_boards', title: 'Company boards', description: 'Greenhouse, Lever, Ashby' },
  { id: 'workday', title: 'Workday', description: 'Workday career sites' },
  { id: 'smartextract', title: 'Career pages', description: 'Any other, read by the model' },
]

/** Where a search is made: search.where with the parts the search names itself. */
export function placeOf(where: Where, query: SearchQuery): Where {
  const own = Object.fromEntries(Object.entries(query.where ?? {}).filter(([, v]) => typeof v === 'string' && v.trim()))
  return { ...where, ...own }
}
const indeedText = (country: string, available: boolean | null) =>
  available === null ? 'Indeed: set the country first' : available ? `Indeed ${country}` : `Indeed: not available in ${country}`

const placeText = (w: Where) =>
  [w.city, w.region, w.country]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(', ')

const BOARDS: { id: 'greenhouse' | 'lever' | 'ashby'; title: string; hint: string }[] = [
  { id: 'greenhouse', title: 'Greenhouse', hint: 'board token, as in boards.greenhouse.io/<token>' },
  { id: 'lever', title: 'Lever', hint: 'company, as in jobs.lever.co/<company>' },
  { id: 'ashby', title: 'Ashby', hint: 'board name, as in jobs.ashbyhq.com/<name>' },
]

interface Props {
  config: RunConfig
  settings: SettingsValues
  overview: Overview | null
  onText: (file: FormFile, at: string) => void // shows a file as text in the place of the pane
}

export function FindPane({ config, settings, overview, onText }: Props) {
  const { search, platforms } = settings
  const employers = config.view?.employers ?? null
  const sites = config.view?.sites ?? null
  const indeedAvailable = config.view?.indeed_available ?? null
  const save = (path: string, value: unknown) => config.save('settings.yaml', path, value)
  const cvs = (config.view?.files ?? []).filter((f) => f.name.startsWith('masters/') && f.exists).map((f) => f.name.slice(8, -3))
  const places = [
    ...new Set(
      search.queries
        .filter((q) => q.enabled)
        .map((q) => placeOf(search.where, q))
        .flatMap((w) => [w.city, w.region, w.country])
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  ]
  const lists = (title: string, path: string, value: string[], placeholder: string) => (
    <Row title={title} wide errors={config.problemsAt(path)}>
      <TagInput aria-label={title} placeholder={placeholder} value={value} onChange={(v) => save(path, v)} />
    </Row>
  )

  return (
    <div>
      <Row
        title="Where you look for work"
        wide
        hint="Every search is made here unless it names its own city. Indeed has no site in some countries: a run then says so and skips it."
        errors={config.problemsAt('search.where')}
      >
        <div className="grid gap-2 sm:grid-cols-3">
          {(['country', 'region', 'city'] as const).map((part) => (
            <Input
              key={part}
              aria-label={part === 'region' ? 'State or region' : part === 'country' ? 'Country' : 'City'}
              placeholder={part === 'country' ? 'Country, e.g. United Kingdom' : part === 'region' ? 'State / region (optional)' : 'City (optional)'}
              list={part === 'country' ? COUNTRY_LIST : undefined}
              defaultValue={search.where[part]}
              onBlur={(e) => e.target.value.trim() !== search.where[part] && save(`search.where.${part}`, e.target.value.trim())}
            />
          ))}
        </div>
        <CountryList />
      </Row>
      <Searches config={config} queries={search.queries} where={search.where} cvs={cvs} />
      <Row
        title="Sites"
        wide
        hint={platforms.jobspy && indeedAvailable === false && indeedText(search.where.country, false)}
        errors={config.problemsAt('platforms')}
      >
        <div className="flex flex-wrap gap-2">
          {SITES.map((site) => {
            const on = Boolean(platforms[site.id])
            return (
              <Button key={site.id} size="sm" variant={on ? 'secondary' : 'outline'} aria-pressed={on} title={site.id === 'jobspy' ? indeedText(search.where.country, indeedAvailable) : site.description} className={cn('rounded-full', !on && 'text-muted-foreground')} onClick={() => save(`platforms.${site.id}`, !on)}>
                {on && <CheckIcon />} {site.title}
              </Button>
            )
          })}
        </div>
      </Row>
      <NumberRow config={config} path="search.max_age_days" value={search.max_age_days} title="Posted within" options={[1, 3, 7, 14, 30]} min={1} max={90} text={(n) => (n === 1 ? 'Last day' : `Last ${n} days`)} />
      <More>
        <NumberRow config={config} path="search.max_per_query" value={search.max_per_query} title="Postings per search" options={[25, 50, 100]} min={1} max={500} text={(n) => `Up to ${n}`} />
        {employers && <Companies config={config} employers={employers} platforms={platforms} onText={() => onText('employers.yaml', '')} />}
        {lists('Leave out titles with', 'search.exclude_titles', search.exclude_titles, 'e.g. intern')}
        {lists('Leave out companies', 'search.exclude_companies', search.exclude_companies, 'e.g. Acme Recruitment')}
        {lists('Leave out descriptions with', 'search.exclude_description_terms', search.exclude_description_terms, 'e.g. security clearance')}
        {lists('Places to keep', 'search.location.accept_patterns', search.location.accept_patterns, places.length ? `From your searches: ${places.join(', ')}` : 'e.g. a nearby town')}
        {lists('Places to drop', 'search.location.reject_patterns', search.location.reject_patterns, 'e.g. a place too far to travel')}
        {sites && (
          <Row title="Sites you apply to yourself" wide errors={config.problemsAt('blocked')}>
            <div className="flex items-start gap-1">
              <TagInput aria-label="Sites you apply to yourself" placeholder="e.g. example-recruiter.com" value={sites.blocked.domains} onChange={(v) => config.save('sites.yaml', 'blocked.domains', v)} />
              <TextToggle of="sites" onClick={() => onText('sites.yaml', '')} />
            </div>
          </Row>
        )}
        <CallsRow config={config} settings={settings} overview={overview} stage="discover" title="Model calls to find" />
        <CallsRow config={config} settings={settings} overview={overview} stage="enrich" title="Model calls to read" />
      </More>
    </div>
  )
}

/** One line per search; the one that is clicked opens for editing. */
function Searches({ config, queries, where, cvs }: { config: RunConfig; queries: SearchQuery[]; where: Where; cvs: string[] }) {
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const save = (next: SearchQuery[]) => config.save('settings.yaml', 'search.queries', next)
  const change = (i: number, part: Partial<SearchQuery>) => save(queries.map((q, j) => (j === i ? { ...q, ...part } : q)))

  function remove(i: number) {
    setOpen(null)
    save(queries.filter((_, j) => j !== i))
    toast(`Deleted “${queries[i].keywords}”`, { duration: 8000, action: { label: 'Undo', onClick: () => save(queries) } })
  }

  return (
    <div className="py-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm">Searches</span>
        <Button variant="ghost" size="sm" className="-mr-2" onClick={() => setOpen('new')}>
          <PlusIcon /> Add
        </Button>
      </div>
      <ul>
        {queries.map((query, i) => (
          <li key={i}>
            {open === i ? (
              <SearchFields
                query={query}
                cvs={cvs}
                onSave={(next) => {
                  setOpen(null)
                  if (JSON.stringify(next) !== JSON.stringify(query)) save(queries.map((q, j) => (j === i ? next : q)))
                }}
                onCancel={() => setOpen(null)}
                onDelete={() => remove(i)}
              />
            ) : (
              <div className="flex items-center gap-3">
                <Checkbox checked={query.enabled} onCheckedChange={(on) => change(i, { enabled: on === true })} aria-label={`Search for ${query.keywords}`} />
                <button
                  type="button"
                  aria-label={`Edit the search ${query.keywords}`}
                  onClick={() => setOpen(i)}
                  className={cn('flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-md px-2 text-left text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring', !query.enabled && 'text-muted-foreground')}
                >
                  <span className="min-w-0 flex-1 truncate">{query.keywords}</span>
                  <span className="max-w-1/2 truncate text-xs text-muted-foreground" title={placeText(placeOf(where, query))}>
                    {[placeOf(where, query).city || placeOf(where, query).region || placeOf(where, query).country, query.remote_ok && 'remote'].filter(Boolean).join(' or ')}
                  </span>
                  <PencilIcon className="size-3.5 shrink-0 text-muted-foreground" />
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {open === 'new' && (
        <SearchFields
          query={{ keywords: '', where: null, remote_ok: true, enabled: true, master: '' }}
          cvs={cvs}
          onSave={(next) => {
            setOpen(null)
            save([...queries, next])
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      <Problems errors={config.problemsAt('search.queries')} />
    </div>
  )
}

function SearchFields({ query, cvs, onSave, onCancel, onDelete }: { query: SearchQuery; cvs: string[]; onSave: (q: SearchQuery) => void; onCancel: () => void; onDelete?: () => void }) {
  const [draft, setDraft] = useState(query)
  const keywords = draft.keywords.trim()
  return (
    <form
      data-escape="own"
      className="my-1 space-y-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (keywords) onSave({ ...draft, keywords })
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel()}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <Input autoFocus aria-label="Job title" placeholder="Job title" value={draft.keywords} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} />
        <Input
          aria-label="City for this search"
          placeholder="City, only for this search (optional)"
          value={draft.where?.city ?? ''}
          onChange={(e) => setDraft({ ...draft, where: e.target.value ? { ...draft.where, city: e.target.value } : null })}
        />
      </div>
      {(cvs.length > 1 || draft.master) && (
        <Pick
          label="CV to score its jobs with"
          value={draft.master || '-default'}
          options={[
            ['-default', 'Score with the default CV'],
            ...cvs.map((cv): [string, string] => [cv, `Score with ${cv}`]),
            ...(draft.master && !cvs.includes(draft.master) ? [[draft.master, `${draft.master} (deleted)`] as [string, string]] : []),
          ]}
          onChange={(v) => setDraft({ ...draft, master: v === '-default' ? '' : v })}
        />
      )}
      <div className="flex items-center gap-2">
        <Label className="mr-auto cursor-pointer gap-2 font-normal">
          <Checkbox checked={draft.remote_ok} onCheckedChange={(on) => setDraft({ ...draft, remote_ok: on === true })} /> Remote too
        </Label>
        {onDelete && (
          <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete the search ${query.keywords}`} title="Delete" onClick={onDelete}>
            <Trash2Icon />
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!keywords}>
          {onDelete ? 'Save' : 'Add'}
        </Button>
      </div>
    </form>
  )
}

/** The companies searched directly, for the sites that are on. */
function Companies({ config, employers, platforms, onText }: { config: RunConfig; employers: EmployersValues; platforms: Record<string, boolean>; onText: () => void }) {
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
      <Row title="Companies you follow">
        <Button variant="outline" className="w-full" aria-expanded={shown} onClick={() => setShown(!shown)}>
          {shown ? 'Done' : `Edit ${count}`}
        </Button>
        <TextToggle of="companies" onClick={onText} />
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
