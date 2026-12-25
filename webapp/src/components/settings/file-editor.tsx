import { yaml } from '@codemirror/lang-yaml'
import CodeMirror, { EditorView } from '@uiw/react-codemirror'
import { Loader2Icon } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ApiError, getConfigFile, saveConfigFile } from '@/api/client'
import type { FieldProblem, FormFile } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { savedToast } from '@/hooks/useConfig'
import { lineOf } from '@/lib/config-files'
import { savedOnceConfirmed } from '@/lib/confirm'
import { errorText } from '@/lib/format'
import { useUnsaved } from '@/lib/unsaved'

export interface FileEditorProps {
  file: FormFile
  at: string // the key to open it at; a file that does not load opens at its first problem
  onSaved: () => void
  onClose?: () => void // back to the form; left out when there is none to go back to
  height?: string
}

/** A whole config file as text, in the place of the form that edits part of it. */
export function FileEditor({ file, at, onSaved, onClose, height = 'min(50vh, 28rem)' }: FileEditorProps) {
  const { resolvedTheme } = useTheme()
  const [saved, setSaved] = useState<string | null>(null) // the text on disk; null while loading
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [problems, setProblems] = useState<FieldProblem[]>([])
  const view = useRef<EditorView | null>(null)
  const all = useRef<HTMLDivElement>(null)
  const dirty = saved !== null && text !== saved
  useUnsaved(file, dirty)

  useEffect(() => {
    let live = true
    getConfigFile(file)
      .then((read) => {
        if (!live) return
        setProblems(read.problems)
        setText(read.text)
        setSaved(read.text)
      })
      .catch((error) => toast.error(errorText(error)))
    return () => {
      live = false
    }
  }, [file])

  /** Scrolls inside the editor only, so that what is wrong stays on the screen above it. */
  function goTo(line: number) {
    const editor = view.current
    if (!editor) return
    const { from } = editor.state.doc.line(Math.min(Math.max(line, 1), editor.state.doc.lines))
    editor.dispatch({ selection: { anchor: from } })
    editor.focus()
    const scroll = () => (editor.scrollDOM.scrollTop = editor.lineBlockAt(from).top - 40)
    requestAnimationFrame(() => {
      scroll()
      all.current?.scrollIntoView({ block: 'nearest' })
      requestAnimationFrame(scroll) // the lines above are measured once they have been on the screen
    })
  }

  async function save() {
    setSaving(true)
    setProblems([])
    try {
      const result = await savedOnceConfirmed((confirmed) => saveConfigFile(file, text, confirmed))
      if (result === null) return
      setSaved(text)
      savedToast(file, onSaved)
      for (const warning of result.warnings) toast.warning(warning)
      onSaved()
      onClose?.()
    } catch (error) {
      if (error instanceof ApiError && error.problems.length > 0) {
        setProblems(error.problems)
        goTo(error.problems[0].line ?? lineOf(text, error.problems[0].loc))
      } else toast.error(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div ref={all} className="scroll-mt-20 space-y-3" data-escape="own">
      {problems.length > 0 && (
        <div role="alert" className="text-sm text-destructive">
          <p>{dirty ? `Not saved: jobbot could not load ${file} like this.` : `jobbot cannot load ${file}. Fix it here and save.`}</p>
          <ul className="list-disc pl-4">
            {problems.map((p, i) => (
              <li key={i} className="break-words">
                {p.line !== null && (
                  <button type="button" className="mr-1 cursor-pointer underline underline-offset-2" onClick={() => goTo(p.line ?? 1)}>
                    {p.loc ? `Line ${p.line}` : `Line ${p.line}, or just above it`}:
                  </button>
                )}
                {p.loc && <code className="text-xs">{p.loc}</code>} {p.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="overflow-hidden rounded-lg border">
        {saved === null ? (
          <Skeleton className="h-80" />
        ) : (
          <CodeMirror
            value={text}
            onChange={setText}
            height={height}
            theme={resolvedTheme === 'dark' ? 'dark' : 'light'}
            extensions={[yaml(), EditorView.lineWrapping, EditorView.contentAttributes.of({ 'aria-label': file })]}
            basicSetup={{ foldGutter: false }}
            className="text-[13px]"
            onCreateEditor={(editor) => {
              view.current = editor
              const first = problems[0]
              goTo(first ? (first.line ?? lineOf(text, first.loc)) : lineOf(text, at))
            }}
          />
        )}
      </div>
      <div className="flex justify-end gap-2">
        {onClose && (
          <Button size="sm" variant="ghost" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
        )}
        <Button size="sm" disabled={!dirty || saving} onClick={() => void save()}>
          {saving && <Loader2Icon className="animate-spin motion-reduce:animate-none" />} Save
        </Button>
      </div>
    </div>
  )
}
