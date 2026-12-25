import { ChevronDownIcon, ChevronUpIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { AnswerRule, AnswersValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { Config } from '@/hooks/useConfig'
import { show } from '@/lib/show'
import { leave, useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'
import { Field, Group, Help, Problems, Row, SaveBar, TagInput, TextField, TOUCH } from './form-kit'
import { IconAction } from './icon-action'

// Questions the profile answers (apply/answers.py from_profile): a fixed answer would win over it.
const PROFILE_OWNS = ['work right', 'authorized to work', 'authorised to work', 'sponsor', 'visa', 'notice period', 'when can you start', 'earliest start', 'first name', 'given name', 'last name', 'surname', 'family name', 'full name', 'email', 'phone', 'mobile']
export const PASSWORD = 'Job site password'
export const ANSWER_TO = 'Answer to' // how the name of each answer's field starts
const ADD = 'add-answer' // the button in the header
const SHOWN = 8 // more are a click away

const inProfile = (rule: AnswerRule) => rule.match.some((word) => PROFILE_OWNS.some((part) => word.toLowerCase().includes(part)))

interface Props {
  config: Config
  answers: AnswersValues
  open: number | 'new' | null // the answer in the dialog
  onOpen: (open: number | 'new' | null) => void
}

/** The button for the block's header. */
export const AddAnswer = ({ onClick }: { onClick: () => void }) => (
  <Button id={ADD} variant="ghost" size="sm" className="text-muted-foreground" aria-label="Add an answer" onClick={onClick}>
    <PlusIcon /> Add
  </Button>
)

/** The fixed answers, a line each: checked top to bottom, the first with a word of the question answers it. */
export function FixedAnswers({ config, answers, open, onOpen }: Props) {
  const [all, setAll] = useState(false)
  const [find, setFind] = useState('')
  const back = useRef(ADD) // where the focus goes when the dialog closes
  const shown = useRef<number | 'new'>('new')
  if (open !== null) shown.current = open
  const at = shown.current // stays while the dialog fades out
  const rules = answers.answers
  const write = (next: AnswerRule[]) => config.save('answers.yaml', 'answers', next)
  const change = (i: number, next: AnswerRule) => write(rules.map((r, j) => (j === i ? next : r)))
  const remove = (i: number) => void write(rules.filter((_, j) => j !== i)) // it comes back with Undo
  function edit(i: number) {
    back.current = `a-edit-${i}`
    onOpen(i)
  }
  /** Enter goes to the next answer. Leaving a field saves it, so the field itself does not hear of the key. */
  function onEnter(e: React.KeyboardEvent<HTMLUListElement>) {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
    const fields = [...e.currentTarget.querySelectorAll<HTMLInputElement>('input[id^="a-answer-"]')]
    const at = fields.indexOf(e.target as HTMLInputElement)
    if (at < 0 || at === fields.length - 1) return
    e.preventDefault()
    e.stopPropagation()
    fields[at + 1].focus()
  }
  /** A new answer goes last; the whole list is shown so that it is seen there. */
  async function add(rule: AnswerRule) {
    const done = await write([...rules, rule])
    if (done) {
      setFind('')
      setAll(true)
      back.current = `a-edit-${rules.length}` // seen there, too
    }
    return done
  }

  const firstUse = new Map<string, number>()
  rules.forEach((rule, i) =>
    rule.match.forEach((word) => {
      const key = word.trim().toLowerCase()
      if (key && !firstUse.has(key)) firstUse.set(key, i)
    }),
  )
  /** What to know about an answer, or nothing. */
  function note(rule: AnswerRule, i: number): string {
    const above = rule.match.filter((word) => (firstUse.get(word.trim().toLowerCase()) ?? i) < i)
    if (above.length) return `“${above.join('”, “')}” is in an answer above, which is used first.`
    return rule.answer.trim() && inProfile(rule) ? 'Your details answer this too; this answer wins over them.' : ''
  }

  const wanted = find.trim().toLowerCase()
  const listed = rules.map((rule, i) => ({ rule, i })).filter(({ rule }) => !wanted || [...rule.match, rule.answer].some((text) => text.toLowerCase().includes(wanted)))
  const visible = all || wanted ? listed : listed.slice(0, SHOWN)

  return (
    <div>
      {rules.length > SHOWN && <Input type="search" className="mb-2" aria-label="Search your answers" placeholder={`Search ${rules.length} answers`} value={find} onChange={(e) => setFind(e.target.value)} />}
      <ul className="divide-y" onKeyDownCapture={onEnter}>
        {visible.map(({ rule, i }) => (
          <li key={i}>
            <div className="flex items-end gap-1 py-1 sm:items-center">
              <div className="grid min-w-0 flex-1 items-center gap-x-3 gap-y-1 sm:grid-cols-2">
                <label htmlFor={`a-answer-${i}`} title={rule.match.join(', ')} className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                  <span className="truncate">{rule.match.join(', ')}</span>
                  {note(rule, i) && <span role="img" aria-label="Worth a look" title={note(rule, i)} className="size-1.5 shrink-0 rounded-full bg-amber-500" />}
                </label>
                {/* By its question: after a removal, what was typed for one answer is not left in the next. */}
                <TextField key={rule.match.join()} id={`a-answer-${i}`} label={`${ANSWER_TO} ${rule.match.join(', ')}`} placeholder="You are asked" quiet={false} value={rule.answer} onSave={(answer) => change(i, { ...rule, answer })} />
              </div>
              <div className="flex shrink-0 items-center">
                <IconAction id={`a-edit-${i}`} label="Edit" of={rule.match.join(', ')} icon={<PencilIcon />} onClick={() => edit(i)} />
                <IconAction label="Delete" of={rule.match.join(', ')} icon={<Trash2Icon />} danger onClick={() => remove(i)} />
              </div>
            </div>
          </li>
        ))}
      </ul>
      {wanted && listed.length === 0 && <p className="py-2 text-sm text-muted-foreground">No answer mentions “{find.trim()}”.</p>}
      {rules.length === 0 && <p className="text-sm text-muted-foreground">None yet: what your details do not answer is asked of you.</p>}
      {!wanted && rules.length > SHOWN && (
        <div className="flex justify-end border-t pt-1">
          <Button variant="ghost" className="-mr-2 text-muted-foreground" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${rules.length}`}
            {all ? <ChevronUpIcon /> : <ChevronDownIcon />}
          </Button>
        </div>
      )}
      <Dialog open={open !== null} onOpenChange={(on) => !on && leave(() => onOpen(null), (name) => name === 'an answer')}>
        <DialogContent
          className={cn('sm:max-w-lg', TOUCH)}
          aria-describedby={undefined}
          onCloseAutoFocus={() => {
            show(back.current)
            back.current = ADD
          }}
        >
          <DialogHeader>
            <DialogTitle>{at === 'new' ? 'Add an answer' : 'Edit an answer'}</DialogTitle>
          </DialogHeader>
          <EditAnswer
            rule={(at !== 'new' && rules[at]) || { match: [], answer: '' }}
            note={at !== 'new' && rules[at] ? note(rules[at], at) : ''}
            config={config}
            onSave={at === 'new' ? add : (next) => change(at, next)}
            onClose={() => onOpen(null)}
          />
        </DialogContent>
      </Dialog>
      <Problems errors={config.problemsAt('answers')} />
      <Password config={config} saved={answers.account_password} />
    </div>
  )
}

/** Not an answer: a line across the whole card and its own name set it apart from the list. */
function Password({ config, saved }: { config: Config; saved: string }) {
  const [typed, setTyped] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const changed = typed !== null && typed.trim() !== saved
  useUnsaved(PASSWORD, changed && !saving)

  async function save() {
    if (saving || typed === null || !changed) return
    setSaving(true)
    if (await config.save('answers.yaml', 'account_password', typed.trim())) setTyped(null)
    setSaving(false)
  }
  return (
    <div className="-mx-3 mt-4 border-t px-3 sm:-mx-4 sm:px-4">
      <Group title="Accounts on job sites" />
      <Row title={PASSWORD} help={config.help('answers.account_password')} htmlFor="a-password" changed={changed} errors={config.problemsAt('account_password')} className="max-w-xl">
        <Field id="a-password" quiet={false} label={PASSWORD} type="password" autoComplete="new-password" placeholder="Not set: you fill in forms that need an account" value={typed ?? saved} onChange={setTyped} onEnter={() => void save()} onEscape={typed !== null ? () => setTyped(null) : undefined} />
      </Row>
      <SaveBar changes={changed ? 1 : 0} saving={saving} onSave={() => void save()} onCancel={() => setTyped(null)} />
    </div>
  )
}

interface EditProps {
  rule: AnswerRule
  note: string
  config: Config
  onSave: (rule: AnswerRule) => Promise<boolean>
  onClose: () => void
}

/** One answer, open for changes. Without a word to look for, it cannot be saved. */
function EditAnswer({ rule, note, config, onSave, onClose }: EditProps) {
  const [draft, setDraft] = useState(rule)
  const [missing, setMissing] = useState(false)
  const changed = JSON.stringify(draft) !== JSON.stringify(rule)
  const [saving, setSaving] = useState(false)
  useUnsaved('an answer', changed && !saving)

  async function save() {
    if (saving) return
    if (draft.match.length === 0) return setMissing(true)
    if (!changed) return onClose()
    setSaving(true)
    const done = await onSave(draft)
    setSaving(false)
    if (done) onClose()
  }

  return (
    <div className="grid gap-4">
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
          <label htmlFor="answer-match">When a question mentions</label>
          <Help of="When a question mentions" text={config.help('answers.answers.match')} />
        </div>
        <TagInput
          id="answer-match"
          autoFocus
          aria-label="When a question mentions"
          placeholder="Words in the question, e.g. driving licence"
          invalid={missing}
          value={draft.match}
          onChange={(match) => {
            setDraft((d) => ({ ...d, match }))
            setMissing(false)
          }}
        />
        {missing && <Problems errors={[{ message: 'Give at least one word of the question, then press Enter.' }]} />}
      </div>
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
          <label htmlFor="answer-text">Answer</label>
          <Help of="Answer" text={config.help('answers.answers.answer')} />
        </div>
        <Input id="answer-text" placeholder="Empty: you are asked" value={draft.answer} onChange={(e) => setDraft((d) => ({ ...d, answer: e.target.value }))} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && void save()} />
      </div>
      {note && <p className="text-xs text-amber-700 dark:text-amber-400">{note}</p>}
      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={saving} onClick={() => void save()}>
          Save
        </Button>
      </DialogFooter>
    </div>
  )
}
