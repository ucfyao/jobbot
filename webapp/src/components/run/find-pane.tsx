import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { suggestSearches } from '@/api/client'
import type { Board, EmployersValues, SearchQuery, SearchSuggestion, SettingsValues, Where } from '@/api/types'
import { FromCv } from '@/components/run/from-cv'
import { NumberRow, Pick, Row, TagsRow } from '@/components/run/run-fields'
import { Help, Problems, Rows, TagInput, TextField } from '@/components/settings/form-kit'
import { IconAction } from '@/components/settings/icon-action'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Config } from '@/hooks/useConfig'
import { COUNTRY_LIST, CountryList } from '@/lib/countries'
import { errorText } from '@/lib/format'
import { useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'

const SITES = [
  { id: 'linkedin', title: 'LinkedIn' },
  { id: 'indeed', title: 'Indeed' },
]

/** Where a search is made: the usual place, with the parts the search names itself. */
export function placeOf(where: Where, query: SearchQuery): Where {
  return { country: query.country.trim() || where.country, region: query.region.trim() || where.region, city: query.city.trim() || where.city }
}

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
  config: Config
  settings: SettingsValues
}

export function FindPane({ config, settings }: Props) {
  const { search } = settings
  const employers = config.view?.employers ?? null
  const save = (path: string, value: unknown) => config.save('settings.yaml', path, value)
  const cvs = (config.view?.files ?? []).filter((f) => f.name.startsWith('masters/') && f.exists).map((f) => f.name.slice(8, -3))
  const noIndeed = search.sites.includes('indeed') && config.view?.indeed_available === false

  return (
    <div>
      <div className="py-2">
        <div className="grid gap-2 sm:grid-cols-3">
          {PLACE.map(({ part, label, placeholder }) => (
            <div key={part}>
              <div className="mb-1.5 flex items-center gap-1.5 text-sm">
                <label htmlFor={`run-${part}`}>{label}</label>
                {part === 'country' && <Help of={label} text={config.help('settings.search.country')} />}
              </div>
              <TextField id={`run-${part}`} label={label} placeholder={placeholder} quiet={false} list={part === 'country' ? COUNTRY_LIST : undefined} value={search[part]} onSave={(v) => save(`search.${part}`, v)} />
              <Problems errors={config.problemsAt(`search.${part}`)} />
            </div>
          ))}
        </div>
        <CountryList />
      </div>
      <Searches config={config} queries={search.queries} where={search} cvs={cvs} />
      <Row title="Sites" hint={noIndeed && `Indeed has no site in ${search.country}: a run skips it.`} wide errors={config.problemsAt('search.sites')}>
        <div className="flex flex-wrap gap-2">
          {SITES.map(({ id, title }) => {
            const on = search.sites.includes(id)
            return (
              <Button key={id} size="sm" variant={on ? 'secondary' : 'outline'} aria-pressed={on} className={cn('rounded-full', !on && 'text-muted-foreground')} onClick={() => void save('search.sites', SITES.map((s) => s.id).filter((site) => (site === id) !== search.sites.includes(site)))}>
                {on && <CheckIcon />} {title}
              </Button>
            )
          })}
        </div>
      </Row>
      {employers && <Companies config={config} employers={employers} />}
      <NumberRow config={config} path="search.max_age_days" value={search.max_age_days} title="Posted within" options={[1, 3, 7, 14, 30]} min={1} max={90} text={(n) => (n === 1 ? 'Last day' : `Last ${n} days`)} />
      <NumberRow config={config} path="search.max_per_query" value={search.max_per_query} title="Postings per search" explain options={[10, 25, 50, 100]} min={1} max={500} text={(n) => `Up to ${n}`} />
      <TagsRow config={config} path="search.exclude_titles" value={search.exclude_titles} title="Leave out titles with" placeholder="e.g. intern" />
      <TagsRow config={config} path="search.exclude_companies" value={search.exclude_companies} title="Leave out companies" placeholder="e.g. Acme Recruitment" />
      <TagsRow config={config} path="search.exclude_description_terms" value={search.exclude_description_terms} title="Leave out descriptions with" placeholder="e.g. security clearance" />
    </div>
  )
}

const PLACE = [
  { part: 'country', label: 'Country', placeholder: 'e.g. Australia' },
  { part: 'region', label: 'State or region', placeholder: 'Optional' },
  { part: 'city', label: 'City', placeholder: 'Optional' },
] as const

const BLANK: SearchQuery = { keywords: '', country: '', region: '', city: '', remote_ok: true, enabled: true, master: '' }
/** Only what was filled in is written to the file: the rest are defaults. */
const filledIn = (query: SearchQuery) => Object.fromEntries(Object.entries(query).filter(([, value]) => value !== '' && value !== true))

/** One line per search; the one that is clicked opens for editing. */
function Searches({ config, queries, where, cvs }: { config: Config; queries: SearchQuery[]; where: Where; cvs: string[] }) {
  const [open, setOpen] = useState<number | 'new' | null>(null)
  const save = (next: SearchQuery[], toFile: unknown = next) => config.save('settings.yaml', 'search.queries', next, toFile)
  const change = (i: number, part: Partial<SearchQuery>) => save(queries.map((q, j) => (j === i ? { ...q, ...part } : q)))

  const first = open === null && !queries.some((q) => q.enabled) // a run needs one: its form is there from the start

  const [suggesting, setSuggesting] = useState(false)
  const [suggested, setSuggested] = useState<SearchSuggestion[] | null>(null)
  const add = (added: SearchQuery[]) => save([...queries, ...added], [...queries, ...added.map(filledIn)])

  async function suggest() {
    setSuggesting(true)
    try {
      const found = await suggestSearches()
      if (found.length > 0) setSuggested(found)
      else toast.info('Nothing to add: your searches cover your CV')
    } catch (error) {
      toast.error('Nothing was suggested', { description: errorText(error) })
    } finally {
      setSuggesting(false)
    }
  }

  function remove(i: number) {
    setOpen(null)
    void save(queries.filter((_, j) => j !== i)) // it comes back with Undo
  }

  return (
    <div className="py-2">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm">Searches</span>
        <div className="-mr-2 flex items-center">
          {!suggested && <FromCv config={config} label="Suggest from your CV" of="Searches" busy={suggesting} onClick={() => void suggest()} />}
          {!first && (
            <Button id="run-searches" variant="ghost" size="sm" onClick={() => setOpen('new')}>
              <PlusIcon /> Add
            </Button>
          )}
        </div>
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
                  className={cn('flex min-h-9 min-w-0 flex-1 cursor-pointer pointer-coarse:min-h-11 items-center gap-3 rounded-md px-2 text-left text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring', !query.enabled && 'text-muted-foreground')}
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
      {first && <SearchFields id="run-searches" query={BLANK} cvs={cvs} onSave={(next) => void add([next])} />}
      {open === 'new' && (
        <SearchFields
          query={BLANK}
          cvs={cvs}
          onSave={(next) => {
            setOpen(null)
            void add([next])
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      {suggested && (
        <Suggested
          searches={suggested}
          showCv={cvs.length > 1}
          onAdd={(picked) => {
            setSuggested(null)
            const have = new Set(queries.map((q) => q.keywords.trim().toLowerCase())) // one may have been added by hand since
            const added = picked.filter(({ title }) => !have.has(title.toLowerCase())).map(({ title, cv }) => ({ ...BLANK, keywords: title, master: cvs.length > 1 ? cv : '' }))
            if (added.length > 0) void add(added)
          }}
          onCancel={() => setSuggested(null)}
        />
      )}
      <Problems errors={config.problemsAt('search.queries')} />
    </div>
  )
}

/** Job titles the AI suggests. None is ticked: each search finds more postings, and scoring them takes model calls. */
function Suggested({ searches, showCv, onAdd, onCancel }: { searches: SearchSuggestion[]; showCv: boolean; onAdd: (picked: SearchSuggestion[]) => void; onCancel: () => void }) {
  const [ticked, setTicked] = useState<string[]>([])
  return (
    <div role="group" aria-label="Suggested searches" data-escape="own" className="my-1 rounded-lg border p-3" onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <p className="mb-1 text-xs text-muted-foreground">Suggested from your CV. Each search adds jobs to score, so tick only the ones you want.</p>
      {searches.map(({ title, cv }, i) => (
        <Label key={title} className="min-h-9 cursor-pointer gap-3 font-normal pointer-coarse:min-h-11">
          <Checkbox autoFocus={i === 0} checked={ticked.includes(title)} onCheckedChange={(on) => setTicked(on === true ? [...ticked, title] : ticked.filter((t) => t !== title))} />
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {showCv && cv && <span className="max-w-1/2 truncate text-xs text-muted-foreground">Score with {cv}</span>}
        </Label>
      ))}
      <div className="mt-2 flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" disabled={ticked.length === 0} onClick={() => onAdd(searches.filter(({ title }) => ticked.includes(title)))}>
          {ticked.length > 0 ? `Add ${ticked.length}` : 'Add'}
        </Button>
      </div>
    </div>
  )
}

/** The form of one search. Without `onCancel` it is always there: it does not take the focus by itself, and is only a job title until something is typed. */
function SearchFields({ id, query, cvs, onSave, onCancel, onDelete }: { id?: string; query: SearchQuery; cvs: string[]; onSave: (q: SearchQuery) => void; onCancel?: () => void; onDelete?: () => void }) {
  const [draft, setDraft] = useState(query)
  const typed = JSON.stringify(draft) !== JSON.stringify(query)
  useUnsaved('a search', typed)
  const keywords = draft.keywords.trim()
  const brief = !onCancel && !typed
  const submit = (
    <Button type="submit" size="sm" disabled={!keywords}>
      {onDelete ? 'Save' : 'Add'}
    </Button>
  )
  return (
    <form
      data-escape={onCancel && 'own'}
      className={cn('my-1 space-y-3', onCancel && 'rounded-lg border p-3')}
      onSubmit={(e) => {
        e.preventDefault()
        if (keywords) onSave({ ...draft, keywords })
      }}
      onKeyDown={(e) => e.key === 'Escape' && onCancel?.()}
    >
      <div className={cn('grid items-center gap-2', brief ? 'grid-cols-[minmax(0,1fr)_auto]' : 'sm:grid-cols-2')}>
        <Input id={id} autoFocus={onCancel !== undefined} aria-label="Job title" placeholder="Job title" value={draft.keywords} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} />
        {brief ? submit : <Input aria-label="City for this search" placeholder="City (optional)" value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.target.value })} />}
      </div>
      {!brief && (cvs.length > 1 || draft.master) && (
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
      <div className={cn('flex items-center gap-2', brief && 'hidden')}>
        <Label className="mr-auto cursor-pointer gap-2 font-normal">
          <Checkbox checked={draft.remote_ok} onCheckedChange={(on) => setDraft({ ...draft, remote_ok: on === true })} /> Remote too
        </Label>
        {onDelete && (
          <IconAction label="Delete" of={`the search ${query.keywords}`} icon={<Trash2Icon />} danger onClick={onDelete} />
        )}
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {!brief && submit}
      </div>
    </form>
  )
}

/** The companies searched directly. */
function Companies({ config, employers }: { config: Config; employers: EmployersValues }) {
  const [shown, setShown] = useState(false)
  const count = BOARDS.reduce((n, b) => n + employers[b.id].length, 0) + employers.workday.length + employers.career_pages.length
  const saveBoards = (id: 'greenhouse' | 'lever' | 'ashby', slugs: string[]) => {
    const boards: Board[] = slugs.map((slug) => employers[id].find((b) => b.slug === slug) ?? { slug, name: '' })
    // A board without a display name is written as its bare slug, as people write it by hand.
    config.save('employers.yaml', id, boards, boards.map((b) => (b.name ? b : b.slug)))
  }
  return (
    <>
      <Row title="Companies you follow" help="Their own job boards are searched directly, whatever sites are on.">
        <Button variant="outline" className="w-full" aria-expanded={shown} aria-label={shown || count > 0 ? undefined : 'Add companies you follow'} onClick={() => setShown(!shown)}>
          {shown ? 'Done' : count > 0 ? `Edit ${count}` : 'Add'}
        </Button>
      </Row>
      {shown && (
        <div className="space-y-5 py-4">
          {BOARDS.map((b) => (
            <Field key={b.id}>
              <FieldLabel htmlFor={`board-${b.id}`}>{b.title}</FieldLabel>
              <TagInput id={`board-${b.id}`} placeholder={b.hint} value={employers[b.id].map((board) => board.slug)} onChange={(slugs) => saveBoards(b.id, slugs)} />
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
  useUnsaved('a company', JSON.stringify(draft) !== saved)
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
        onChange={(next) => {
          setDraft(next)
          if (next.length < draft.length) save(next) // a row was removed
        }}
      />
      {unfinished && <FieldDescription className="mt-2">Saved once every field is filled in.</FieldDescription>}
    </div>
  )
}
