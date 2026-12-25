import { ChevronDownIcon, ChevronUpIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { AnswerRule, AnswersValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Config } from '@/hooks/useConfig'
import { leave, useUnsaved } from '@/lib/unsaved'
import { cn } from '@/lib/utils'
import { Field, Group, Help, Problems, Row, SaveBar, TagInput } from './form-kit'

// Questions the profile answers (apply/answers.py from_profile): a fixed answer would win over it.
const PROFILE_OWNS = ['work right', 'authorized to work', 'authorised to work', 'sponsor', 'visa', 'notice period', 'when can you start', 'earliest start', 'first name', 'given name', 'last name', 'surname', 'family name', 'full name', 'email', 'phone', 'mobile']
export const PASSWORD = 'Job site password'
const SHOWN = 8 // more are a click away

const inProfile = (rule: AnswerRule) => rule.match.some((word) => PROFILE_OWNS.some((part) => word.toLowerCase().includes(part)))

/** The fixed answers, a line each: checked top to bottom, the first with a word of the question answers it. */
export function FixedAnswers({ config, answers }: { config: Config; answers: AnswersValues }) {
  const [open, setOpen] = useState<number | 'new' | null>(null)
  /** Opens another; the one open now is asked about first when it has changes. */
  const turnTo = (next: number | 'new') => leave(() => setOpen(next), (name) => name === 'an answer')
  const addButton = useRef<HTMLButtonElement>(null)
  /** Closes a new answer; the button that opened it is back, and has the focus again. */
  function closeNew() {
    flushSync(() => setOpen(null))
    addButton.current?.focus()
  }
  const [all, setAll] = useState(false)
  const [find, setFind] = useState('')
  const rules = answers.answers
  const write = (next: AnswerRule[]) => config.save('answers.yaml', 'answers', next)
  /** A new answer goes last; the whole list is shown so that it is seen there. */
  async function add(rule: AnswerRule) {
    const done = await write([...rules, rule])
    if (done) {
      setFind('')
      setAll(true)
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
  const listed = rules.map((rule, i) => ({ rule, i })).filter(({ rule, i }) => !wanted || i === open || [...rule.match, rule.answer].some((text) => text.toLowerCase().includes(wanted)))
  const visible = all || wanted ? listed : listed.filter(({ i }, at) => at < SHOWN || i === open)

  return (
    <div>
      {rules.length > SHOWN && <Input type="search" className="mb-2" aria-label="Search your answers" placeholder={`Search ${rules.length} answers`} value={find} onChange={(e) => setFind(e.target.value)} />}
      <ul className="divide-y">
        {visible.map(({ rule, i }) => (
          <li key={i}>
            {open === i ? (
              <EditAnswer
                rule={rule}
                note={note(rule, i)}
                config={config}
                onSave={(next) => write(rules.map((r, j) => (j === i ? next : r)))}
                onClose={() => setOpen(null)}
                onRemove={() => {
                  setOpen(null)
                  void write(rules.filter((_, j) => j !== i))
                }}
              />
            ) : (
              <button
                type="button"
                aria-label={`Edit the answer to ${rule.match.join(', ')}`}
                className="grid min-h-9 w-full cursor-pointer items-center gap-x-3 rounded-md py-1.5 text-left text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:grid-cols-2 pointer-coarse:min-h-11"
                onClick={() => turnTo(i)}
              >
                <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
                  <span className="truncate">{rule.match.join(', ')}</span>
                  {note(rule, i) && <span role="img" aria-label="Worth a look" title={note(rule, i)} className="size-1.5 shrink-0 rounded-full bg-amber-500" />}
                </span>
                <span className={cn('truncate', !rule.answer.trim() && 'text-muted-foreground')}>{rule.answer.trim() || 'You are asked'}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      {wanted && listed.length === 0 && <p className="py-2 text-sm text-muted-foreground">No answer mentions “{find.trim()}”.</p>}
      {open === 'new' && (
        <EditAnswer
          rule={{ match: [], answer: '' }}
          note=""
          config={config}
          onSave={add}
          onClose={closeNew}
        />
      )}
      <div className={cn('flex justify-between', rules.length > 0 && open !== 'new' && 'border-t pt-1')}>
        {open !== 'new' && (
          <Button ref={addButton} variant="ghost" className="-ml-2 text-muted-foreground" onClick={() => turnTo('new')}>
            <PlusIcon /> Add an answer
          </Button>
        )}
        {!wanted && rules.length > SHOWN && (
          <Button variant="ghost" className="-mr-2 ml-auto text-muted-foreground" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show fewer' : `Show all ${rules.length}`}
            {all ? <ChevronUpIcon /> : <ChevronDownIcon />}
          </Button>
        )}
      </div>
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
  onRemove?: () => void
}

/** One answer, open for changes. Without a word to look for, it cannot be saved. */
function EditAnswer({ rule, note, config, onSave, onClose, onRemove }: EditProps) {
  const [draft, setDraft] = useState(rule)
  const [missing, setMissing] = useState(false)
  const changed = JSON.stringify(draft) !== JSON.stringify(rule)
  const [saving, setSaving] = useState(false)
  useUnsaved('an answer', changed && !saving)

  async function save() {
    if (saving) return
    if (!changed && onRemove) return onClose()
    if (draft.match.length === 0) return setMissing(true)
    setSaving(true)
    const done = await onSave(draft)
    setSaving(false)
    if (done) onClose()
  }

  return (
    <div
      data-escape="own"
      className="space-y-3 rounded-lg bg-muted/40 p-3"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
          <label htmlFor="answer-match">When a question mentions</label>
          <Help of="When a question mentions" text={config.help('answers.answers.match')} />
        </div>
        <TagInput
          id="answer-match"
          autoFocus={!onRemove}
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
      <div className="flex justify-end gap-2">
        {onRemove && (
          <Button size="sm" variant="ghost" className="mr-auto" onClick={onRemove}>
            <Trash2Icon /> Remove
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button size="sm" disabled={saving} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </div>
  )
}
