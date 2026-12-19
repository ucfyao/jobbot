import { markdown } from '@codemirror/lang-markdown'
import { yaml } from '@codemirror/lang-yaml'
import CodeMirror, { EditorView } from '@uiw/react-codemirror'
import { FilePlusIcon, Loader2Icon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, getConfigFile, saveConfigFile } from '@/api/client'
import type { ConfigFileInfo, FieldProblem } from '@/api/types'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { errorText } from '@/lib/format'
import { cn } from '@/lib/utils'

const GROUPS: { title: string; match: (name: string) => boolean }[] = [
  { title: 'About you', match: (n) => n === 'profile.yaml' || n === 'answers.yaml' },
  { title: 'Writing', match: (n) => n === 'preferences.md' || n === 'cover_template.md' },
  { title: 'Master CVs', match: (n) => n.startsWith('masters/') },
  { title: 'Also in the forms', match: (n) => ['settings.yaml', 'employers.yaml', 'sites.yaml'].includes(n) },
]

const ABOUT: Record<string, string> = {
  'profile.yaml': 'Contact details, work rights, and the facts a CV must keep.',
  'answers.yaml': 'Fixed answers to application form questions, matched by keywords.',
  'preferences.md': 'What jobs you want, in your words. Scoring reads it.',
  'cover_template.md': 'Style guide for cover letters.',
  'settings.yaml': 'Everything on the Search, Sources and Pipeline pages, plus a few rarer keys.',
  'employers.yaml': 'The company boards on the Sources page.',
  'sites.yaml': 'The site rules on the Sources page.',
}

const label = (name: string) => name.replace(/^masters\//, '')

interface Props {
  name: string // the open file, kept by the app so other pages can open one
  onName: (name: string) => void
  files: ConfigFileInfo[]
  onSaved: () => void
}

export function FilesSettings({ files, onSaved, name: requested, onName: setName }: Props) {
  // "masters/" opens the first master CV; a name that is not a config file falls back to the profile.
  const name = files.some((f) => f.name === requested)
    ? requested
    : (files.find((f) => f.name.startsWith(requested))?.name ?? 'profile.yaml')
  const { resolvedTheme } = useTheme()
  const [saved, setSaved] = useState<string | null>(null) // text on disk; null while loading
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const [newMaster, setNewMaster] = useState('')
  const dirty = saved !== null && text !== saved

  useEffect(() => {
    let live = true
    setSaved(null)
    setProblems([])
    getConfigFile(name)
      .then((file) => {
        if (!live) return
        setSaved(file.text)
        setText(file.text)
      })
      .catch((error) => toast.error(errorText(error)))
    return () => {
      live = false
    }
  }, [name])

  function open(next: string) {
    if (next === name) return
    if (dirty && !window.confirm(`Discard your changes to ${name}?`)) return
    setName(next)
  }

  async function save() {
    setSaving(true)
    setProblems([])
    try {
      const result = await saveConfigFile(name, text)
      setSaved(text)
      toast.success(`Saved ${name}`)
      for (const warning of result.warnings) toast.warning(warning)
      onSaved()
    } catch (error) {
      if (error instanceof ApiError && error.problems.length > 0) {
        setProblems(error.problems)
        toast.error(`Not saved: ${name} has problems`)
      } else toast.error(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  async function createMaster() {
    const slug = newMaster.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    if (!slug) return
    const path = `masters/${slug}.md`
    if (files.some((f) => f.name === path)) return open(path)
    try {
      await saveConfigFile(path, `# ${newMaster.trim()} master CV\n`)
      setNewMaster('')
      onSaved()
      setName(path)
    } catch (error) {
      toast.error(errorText(error))
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[14rem_1fr]">
      <nav className="space-y-4" aria-label="Config files">
        {GROUPS.map((group) => {
          const items = files.filter((f) => group.match(f.name))
          return (
            <div key={group.title} className="space-y-1">
              <div className="px-2 text-xs font-medium text-muted-foreground">{group.title}</div>
              {items.map((f) => (
                <button
                  key={f.name}
                  type="button"
                  onClick={() => open(f.name)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted',
                    f.name === name && 'bg-muted font-medium',
                  )}
                >
                  <span className="truncate font-mono text-[13px]">{label(f.name)}</span>
                  {!f.exists && <span className="text-xs text-muted-foreground">new</span>}
                </button>
              ))}
              {group.title === 'Master CVs' && (
                <form
                  className="flex gap-1 pt-1"
                  onSubmit={(e) => {
                    e.preventDefault()
                    createMaster()
                  }}
                >
                  <Input className="h-8" placeholder="New master, e.g. go" value={newMaster} onChange={(e) => setNewMaster(e.target.value)} />
                  <Button type="submit" variant="ghost" size="icon-sm" aria-label="Add master CV" disabled={!newMaster.trim()}>
                    <FilePlusIcon />
                  </Button>
                </form>
              )}
            </div>
          )
        })}
      </nav>

      <div className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0">
            <h2 className="font-mono text-sm font-medium">{name}</h2>
            <p className="text-sm text-muted-foreground">{ABOUT[name] ?? 'A master CV: tailoring starts from it, and never adds what it lacks.'}</p>
          </div>
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" size="sm" disabled={!dirty || saving} onClick={() => saved !== null && setText(saved)}>
              Discard
            </Button>
            <Button size="sm" disabled={!dirty || saving} onClick={save}>
              {saving && <Loader2Icon className="animate-spin" />} Save
            </Button>
          </div>
        </div>

        {problems.length > 0 && (
          <Alert variant="destructive">
            <AlertTitle>Not saved: jobbot could not load it like this</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4">
                {problems.map((p, i) => (
                  <li key={i}>
                    {p.line !== null && `Line ${p.line}: `}
                    {p.loc && <code className="text-xs">{p.loc}</code>} {p.message}
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}

        <div className="overflow-hidden rounded-lg border">
          {saved === null ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 8 }, (_, i) => (
                <Skeleton key={i} className="h-4" style={{ width: `${40 + ((i * 37) % 50)}%` }} />
              ))}
            </div>
          ) : (
            <CodeMirror
              value={text}
              onChange={setText}
              height="min(70vh, 48rem)"
              theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
              extensions={[name.endsWith('.md') ? markdown() : yaml(), EditorView.lineWrapping]}
              basicSetup={{ foldGutter: false, highlightActiveLine: false }}
              className="text-[13px]"
            />
          )}
        </div>
      </div>
    </div>
  )
}
