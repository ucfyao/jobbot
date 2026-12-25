import { syntaxTree } from '@codemirror/language'
import { Decoration, type DecorationSet, EditorSelection, type EditorState, EditorView, type Range, ViewPlugin, type ViewUpdate, WidgetType } from '@uiw/react-codemirror'

// Markdown shown laid out while it is edited. The text is never rewritten: marks (**, >, …) are only hidden, and
// show again on the lines the cursor is on. The # of a heading never shows: its look and the style menu say what it is.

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
const heading = Decoration.replace({ whole: true }) // the cursor steps over it, and Backspace after it takes all of it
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
        if (name === 'HeaderMark' && start === line.from && doc.sliceString(end, end + 1) === ' ') {
          found.push(heading.range(start, end + 1))
          return
        }
        if (open.has(line.number) || end > line.to || end === start) return
        const parent = node.parent?.name ?? ''
        const withSpace = doc.sliceString(end, end + 1) === ' ' ? end + 1 : end
        if (name === 'HeaderMark' && parent.startsWith('ATX')) found.push(hidden.range(start, end))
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
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.decorations.update({ filter: (_from, _to, { spec }) => spec.whole === true }) ?? Decoration.none),
  },
)

// ── What the buttons do ──────────────────────────────────────────────────────

const START = /^\s*(?:#{1,6} +|[-*+] +|\d+[.)] +)/ // what a line may start with already
export const STYLES = { '': 'Text', '# ': 'Title', '## ': 'Heading', '### ': 'Subheading' } as const
export type Style = keyof typeof STYLES
export const BULLETS = '- '
export const NUMBERS = '1. '

const startsWith = (text: string, mark: string) => (mark === NUMBERS ? /^\s*\d+[.)] /.test(text) : mark === BULLETS ? /^\s*[-*+] /.test(text) : text.startsWith(mark))

/** Starts every selected line with `mark` ("## ", "- ", "1. ", or "" for plain text), in the place of another. A list that is one already goes back to text. */
export function startLines(view: EditorView, mark: string): boolean {
  const { doc, selection } = view.state
  const lines = []
  const { from, to } = selection.main
  for (let n = doc.lineAt(from).number; n <= doc.lineAt(to).number; n++) lines.push(doc.line(n))
  const written = lines.length > 1 ? lines.filter((line) => line.text.trim()) : lines
  const off = (mark === BULLETS || mark === NUMBERS) && written.every((line) => startsWith(line.text, mark))
  const start = (i: number) => (off ? '' : mark === NUMBERS ? `${i + 1}. ` : mark)
  const changes = view.state.changes(written.map((line, i) => ({ from: line.from, to: line.from + (START.exec(line.text)?.[0].length ?? 0), insert: start(i) })))
  // After what is put in: the cursor of an empty line goes behind the mark.
  view.dispatch({ changes, selection: selection.map(changes, 1), userEvent: 'input', scrollIntoView: true })
  view.focus()
  return true
}

/** The mark around the cursor: the whole of a bold or italic piece of text, or null. */
function around(state: EditorState, from: number, to: number, name: string) {
  for (let node: ReturnType<typeof syntaxTree>['topNode'] | null = syntaxTree(state).resolveInner(from, 1); node; node = node.parent) if (node.name === name && node.to >= to) return node
  return null
}

/** What the text at the cursor is, for the buttons to show. */
export function formatAt(state: EditorState) {
  const { from, to } = state.selection.main
  const { text } = state.doc.lineAt(from)
  const style = (Object.keys(STYLES) as Style[]).findLast((mark) => mark && text.startsWith(mark)) ?? ''
  return { style, bold: around(state, from, to, 'StrongEmphasis') !== null, italic: around(state, from, to, 'Emphasis') !== null, bullets: startsWith(text, BULLETS), numbers: startsWith(text, NUMBERS) }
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

/** Puts `mark` around the text, or takes it off. */
function wrap(view: EditorView, mark: string, name: string): boolean {
  const { state } = view
  const { from, to } = chosen(state)
  const size = mark.length
  const now = around(state, from, to, name)
  if (now) {
    view.dispatch({ changes: [{ from: now.from, to: now.from + size }, { from: now.to - size, to: now.to }], userEvent: 'delete' })
  } else if (state.doc.lineAt(from).number === state.doc.lineAt(to).number) {
    view.dispatch({ changes: [{ from, insert: mark }, { from: to, insert: mark }], selection: EditorSelection.range(from + size, to + size), userEvent: 'input' })
  }
  view.focus()
  return true
}

export const bold = (view: EditorView) => wrap(view, '**', 'StrongEmphasis')
export const italic = (view: EditorView) => wrap(view, '*', 'Emphasis')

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
