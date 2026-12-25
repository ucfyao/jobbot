import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from '@codemirror/lang-markdown'
import CodeMirror, { EditorView, keymap, Prec } from '@uiw/react-codemirror'
import { BoldIcon, ChevronDownIcon, ItalicIcon, LinkIcon, ListIcon, ListOrderedIcon } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { bold, BULLETS, formatAt, italic, link, livePreview, NUMBERS, startLines, type Style, STYLES } from '@/lib/live-preview'
import { cn } from '@/lib/utils'
import { IconAction } from './icon-action'

const TOOLS = [
  { label: 'Bold', icon: <BoldIcon />, on: 'bold', run: bold, extra: true },
  { label: 'Italic', icon: <ItalicIcon />, on: 'italic', run: italic, extra: true },
  { label: 'Bulleted list', icon: <ListIcon />, on: 'bullets', run: (view: EditorView) => startLines(view, BULLETS), extra: false },
  { label: 'Numbered list', icon: <ListOrderedIcon />, on: 'numbers', run: (view: EditorView) => startLines(view, NUMBERS), extra: true },
  { label: 'Link', icon: <LinkIcon />, on: null, run: link, extra: true },
] as const
const LOOKS: Record<Style, string> = { '': '', '# ': 'text-lg font-semibold', '## ': 'text-base font-semibold', '### ': 'font-semibold' }
const PLAIN = { style: '' as Style, bold: false, italic: false, bullets: false, numbers: false }

// Enter goes on with a list; on an empty item it ends the list.
const nextLine = insertNewlineContinueMarkupCommand({ nonTightLists: false })

const looks = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'inherit' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'inherit', lineHeight: '1.6' },
  '.cm-content': { padding: '8px 0', caretColor: 'currentColor' },
  '.cm-line': { padding: '0 10px' },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
  '.md-h1': { fontSize: '1.3em', fontWeight: '600' },
  '.md-h2': { fontSize: '1.12em', fontWeight: '600' },
  '.md-h3, .md-bold': { fontWeight: '600' },
  '.md-italic': { fontStyle: 'italic' },
  '.md-strike': { textDecoration: 'line-through' },
  '.md-link': { textDecoration: 'underline', textUnderlineOffset: '2px' },
  '.md-quote, .md-note': { color: 'var(--muted-foreground)' },
  '.md-code': { fontFamily: 'var(--font-mono, ui-monospace, monospace)', fontSize: '0.92em' },
})

export interface MarkdownEditorProps {
  label: string
  value: string
  placeholder?: string
  onChange: (text: string) => void
  plain?: boolean // only headings and bullets, which are all a CV for a job has
  tall?: boolean // for a whole CV
}

/** Markdown edited as it will look. The text is the file's own, so nothing but what is typed changes. */
export function MarkdownEditor({ label, value, placeholder, onChange, plain = false, tall = false }: MarkdownEditorProps) {
  const view = useRef<EditorView | null>(null)
  const [now, setNow] = useState(PLAIN) // what the text at the cursor is
  const extensions = useMemo(
    () => [
      markdown({ base: markdownLanguage, completeHTMLTags: false, addKeymap: false }),
      livePreview,
      looks,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'true' }),
      Prec.high(keymap.of([...(plain ? [] : [{ key: 'Mod-b', run: bold }, { key: 'Mod-i', run: italic }, { key: 'Mod-k', run: link }]), { key: 'Enter', run: nextLine }, { key: 'Backspace', run: deleteMarkupBackward }])),
    ],
    [label, plain],
  )
  return (
    <div className="overflow-hidden rounded-lg border border-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 border-b px-1 py-0.5">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="w-28 justify-between font-normal pointer-coarse:h-11" aria-label={`Text style: ${STYLES[now.style]}`}>
              {STYLES[now.style]} <ChevronDownIcon className="text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-40"
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              view.current?.focus()
            }}
          >
            <DropdownMenuRadioGroup value={now.style} onValueChange={(mark) => view.current && startLines(view.current, mark)}>
              {(Object.keys(STYLES) as Style[]).map((mark) => (
                <DropdownMenuRadioItem key={mark} value={mark} className={cn('pointer-coarse:min-h-11', LOOKS[mark])}>
                  {STYLES[mark]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {TOOLS.filter((tool) => !plain || !tool.extra).map(({ label: name, icon, on, run }) => (
          // A press must not take the focus, and with it the selection, out of the text.
          <IconAction key={name} label={name} icon={icon} on={on === null ? undefined : now[on]} onMouseDown={(e) => e.preventDefault()} onClick={() => view.current && run(view.current)} />
        ))}
      </div>
      <CodeMirror
        autoFocus
        value={value}
        onChange={onChange}
        onUpdate={({ state, docChanged, selectionSet }) => {
          if (docChanged || selectionSet) setNow((before) => (JSON.stringify(formatAt(state)) === JSON.stringify(before) ? before : formatAt(state)))
        }}
        placeholder={placeholder}
        theme="none"
        minHeight="7rem"
        maxHeight={tall ? '70vh' : '60vh'}
        indentWithTab={false} // Tab goes on to the buttons, as in any form
        basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false, highlightActiveLineGutter: false, highlightSelectionMatches: false, syntaxHighlighting: false, autocompletion: false, bracketMatching: false, closeBrackets: false, drawSelection: false }}
        extensions={extensions}
        className="text-sm pointer-coarse:text-base"
        onCreateEditor={(editor) => {
          view.current = editor
        }}
      />
    </div>
  )
}
