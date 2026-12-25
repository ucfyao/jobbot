import { syntaxTree } from '@codemirror/language'
import { Decoration, type DecorationSet, EditorSelection, type EditorState, EditorView, type Range, ViewPlugin, type ViewUpdate, WidgetType } from '@uiw/react-codemirror'

// Markdown shown laid out while it is edited. The text is never rewritten: marks (#, **, …) are only hidden, and
// show again on the lines the cursor is on.

class Bullet extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const dot = document.createElement('span')
    dot.textContent = '•'
    return dot
  }
}

const hidden = Decoration.replace({})
const bullet = Decoration.replace({ widget: new Bullet() })
const LINES: Record<string, string> = { ATXHeading1: 'md-h1', ATXHeading2: 'md-h2', ATXHeading3: 'md-h3', ATXHeading4: 'md-h3', ATXHeading5: 'md-h3', ATXHeading6: 'md-h3', Blockquote: 'md-quote', Table: 'md-code', FencedCode: 'md-code', CommentBlock: 'md-note' }
const SPANS: Record<string, string> = { StrongEmphasis: 'md-bold', Emphasis: 'md-italic', Strikethrough: 'md-strike', InlineCode: 'md-code', Link: 'md-link' }
const MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark'])

function decorate(view: EditorView): DecorationSet {
  const { state } = view
  const { doc } = state
  const found: Range<Decoration>[] = []
  const open = new Set<number>() // the lines being edited
  if (view.hasFocus)
    for (const range of state.selection.ranges) for (let n = doc.lineAt(range.from).number; n <= doc.lineAt(range.to).number; n++) open.add(n)

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter({ name, from: start, to: end, node }) {
        if (LINES[name]) {
          const last = doc.lineAt(Math.min(end, to)).number
          for (let n = doc.lineAt(Math.max(start, from)).number; n <= last; n++) found.push(Decoration.line({ class: LINES[name] }).range(doc.line(n).from))
        }
        if (SPANS[name] && end > start) found.push(Decoration.mark({ class: SPANS[name] }).range(start, end))
        const line = doc.lineAt(start)
        if (open.has(line.number) || end > line.to || end === start) return
        const parent = node.parent?.name ?? ''
        const withSpace = doc.sliceString(end, end + 1) === ' ' ? end + 1 : end
        if (name === 'HeaderMark' && parent.startsWith('ATX')) found.push(hidden.range(start, start === line.from ? withSpace : end))
        else if (name === 'QuoteMark') found.push(hidden.range(start, withSpace))
        else if (name === 'ListMark' && node.parent?.parent?.name === 'BulletList') found.push(bullet.range(start, end))
        else if (MARKS.has(name) && parent !== 'FencedCode') found.push(hidden.range(start, end))
        else if (['LinkMark', 'URL', 'LinkTitle'].includes(name) && parent === 'Link' && node.parent?.getChild('URL')) found.push(hidden.range(start, end))
      },
    })
  }
  return Decoration.set(found, true)
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = decorate(view)
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = decorate(update.view)
    }
  },
  { decorations: (plugin) => plugin.decorations },
)

// ── What the buttons do ──────────────────────────────────────────────────────

const START = /^\s*(?:#{1,6} +|[-*+] +)/ // what a line may start with already

/** Starts every selected line with `mark` ("## ", "- "), in the place of another; when all have it, takes it off. */
export function startLines(view: EditorView, mark: string): boolean {
  const { doc, selection } = view.state
  const lines = []
  const { from, to } = selection.main
  for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) lines.push(doc.line(n))
  const written = lines.length > 1 ? lines.filter((line) => line.text.trim()) : lines
  const off = written.length > 0 && written.every((line) => line.text.startsWith(mark))
  const changes = view.state.changes(written.map((line) => ({ from: line.from, to: line.from + (START.exec(line.text)?.[0].length ?? 0), insert: off ? '' : mark })))
  // After what is put in: the cursor of an empty line goes behind the mark.
  view.dispatch({ changes, selection: selection.map(changes, 1), userEvent: 'input', scrollIntoView: true })
  view.focus()
  return true
}

/** The selection, or the word the cursor is in, without the spaces around it or the mark its line starts with. */
function chosen(state: EditorState): { from: number; to: number } {
  const { main } = state.selection
  let { from, to } = main.empty ? (state.wordAt(main.head) ?? main) : main
  const line = state.doc.lineAt(from)
  from = Math.min(to, Math.max(from, line.from + (START.exec(line.text)?.[0].length ?? 0)))
  while (from < to && /\s/.test(state.sliceDoc(from, from + 1))) from++
  while (to > from && /\s/.test(state.sliceDoc(to - 1, to))) to--
  return { from, to }
}

/** Makes the text bold, or no longer bold. */
export function bold(view: EditorView): boolean {
  const { state } = view
  const { from, to } = chosen(state)
  let around = syntaxTree(state).resolveInner(from, 1)
  while (around.parent && around.name !== 'StrongEmphasis') around = around.parent
  if (around.name === 'StrongEmphasis' && around.to >= to) {
    view.dispatch({ changes: [{ from: around.from, to: around.from + 2 }, { from: around.to - 2, to: around.to }], userEvent: 'delete' })
  } else if (state.doc.lineAt(from).number === state.doc.lineAt(to).number) {
    view.dispatch({ changes: [{ from, insert: '**' }, { from: to, insert: '**' }], selection: EditorSelection.range(from + 2, to + 2), userEvent: 'input' })
  }
  view.focus()
  return true
}

/** Makes the text a link, with its address selected to type over. */
export function link(view: EditorView): boolean {
  const { from, to } = chosen(view.state)
  const text = view.state.sliceDoc(from, to)
  if (!text.includes('\n')) {
    const address = 'https://'
    const at = from + (text || 'text').length + 3
    view.dispatch({ changes: { from, to, insert: `[${text || 'text'}](${address})` }, selection: EditorSelection.range(at, at + address.length), userEvent: 'input' })
  }
  view.focus()
  return true
}
