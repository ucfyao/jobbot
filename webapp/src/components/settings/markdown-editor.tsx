import { deleteMarkupBackward, insertNewlineContinueMarkupCommand, markdown, markdownLanguage } from '@codemirror/lang-markdown'
import CodeMirror, { EditorView, keymap, Prec } from '@uiw/react-codemirror'
import { BoldIcon, Heading2Icon, Heading3Icon, LinkIcon, ListIcon } from 'lucide-react'
import { useMemo, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { bold, link, livePreview, startLines } from '@/lib/live-preview'

const TOOLS = [
  { label: 'Heading', icon: <Heading2Icon />, run: (view: EditorView) => startLines(view, '## ') },
  { label: 'Subheading', icon: <Heading3Icon />, run: (view: EditorView) => startLines(view, '### ') },
  { label: 'Bold', icon: <BoldIcon />, run: bold },
  { label: 'List', icon: <ListIcon />, run: (view: EditorView) => startLines(view, '- ') },
  { label: 'Link', icon: <LinkIcon />, run: link },
]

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
}

/** Markdown edited as it will look. The text is the file's own, so nothing but what is typed changes. */
export function MarkdownEditor({ label, value, placeholder, onChange }: MarkdownEditorProps) {
  const view = useRef<EditorView | null>(null)
  const extensions = useMemo(
    () => [
      markdown({ base: markdownLanguage, completeHTMLTags: false, addKeymap: false }),
      livePreview,
      looks,
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ 'aria-label': label, spellcheck: 'true' }),
      Prec.high(keymap.of([{ key: 'Mod-b', run: bold }, { key: 'Mod-k', run: link }, { key: 'Enter', run: nextLine }, { key: 'Backspace', run: deleteMarkupBackward }])),
    ],
    [label],
  )
  return (
    <div className="overflow-hidden rounded-lg border border-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
      <div role="toolbar" aria-label="Formatting" className="flex gap-0.5 border-b px-1 py-0.5">
        {TOOLS.map((tool) => (
          <Tooltip key={tool.label} disableHoverableContent>
            <TooltipTrigger asChild>
              {/* A press must not take the focus, and with it the selection, out of the text. */}
              <Button variant="ghost" size="icon-sm" className="text-muted-foreground pointer-coarse:size-11" aria-label={tool.label} onMouseDown={(e) => e.preventDefault()} onClick={() => view.current && tool.run(view.current)}>
                {tool.icon}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{tool.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <CodeMirror
        autoFocus
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        theme="none"
        minHeight="7rem"
        maxHeight="60vh"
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
