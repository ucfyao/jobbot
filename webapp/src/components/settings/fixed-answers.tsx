import { PlusIcon, Trash2Icon } from 'lucide-react'
import type { AnswerRule, AnswersValues, FieldProblem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { LongInput, Problems, TagInput, type useConfigForm } from './form-kit'

export const ANSWER_KEYS = ['answers', 'account_password'] as const
export type AnswersForm = ReturnType<typeof useConfigForm<AnswersValues, (typeof ANSWER_KEYS)[number]>>

// Questions the profile answers (work rights, sponsorship, notice period): a fixed answer would win over it.
const PROFILE_OWNS = ['work right', 'authorized to work', 'authorised to work', 'sponsor', 'visa', 'notice period', 'when can you start', 'earliest start']

/** Which rule answers salary questions: it has a field of its own on the page. */
export const salaryRule = (rules: AnswerRule[]) => rules.findIndex((rule) => rule.match.some((word) => word.toLowerCase().includes('salary')))

/** What must be fixed before the answers can be saved: a rule needs a keyword. */
export function answerProblems(draft: Pick<AnswersValues, 'answers'>): FieldProblem[] {
  return draft.answers.flatMap((rule, i) =>
    rule.match.some((word) => word.trim()) ? [] : [{ loc: `answers.${i}.match`, message: 'Give at least one keyword', line: null }],
  )
}

/** The fixed answers: checked top to bottom, the first rule with a keyword in the question answers it. */
export function FixedAnswers({ form }: { form: AnswersForm }) {
  const d = form.draft
  if (!d) return null
  const rules = d.answers
  const write = (next: AnswerRule[]) => form.set('answers', next)
  const change = (i: number, to: Partial<AnswerRule>) => write(rules.map((rule, j) => (j === i ? { ...rule, ...to } : rule)))
  const firstUse = new Map<string, number>()
  rules.forEach((rule, i) =>
    rule.match.forEach((word) => {
      const key = word.trim().toLowerCase()
      if (key && !firstUse.has(key)) firstUse.set(key, i)
    }),
  )
  const columns = 'grid grid-cols-[1fr_2.25rem] items-start gap-2 sm:grid-cols-[1fr_1fr_2.25rem]'

  return (
    <>
      <div className="space-y-4 sm:space-y-3">
        <div aria-hidden className={cn(columns, 'text-sm font-medium max-sm:hidden')}>
          <span>When a question mentions</span>
          <span>Answer</span>
        </div>
        {rules.map((rule, i) => {
          if (i === salaryRule(rules)) return null // shown as Expected salary
          const shadowed = rule.match.filter((word) => (firstUse.get(word.trim().toLowerCase()) ?? i) < i)
          const owned = rule.match.some((word) => PROFILE_OWNS.some((part) => word.toLowerCase().includes(part)))
          return (
            <div key={i} className="space-y-1">
              <div className={columns}>
                <div className="max-sm:col-span-2">
                  <TagInput
                    aria-label={`Keywords of answer ${i + 1}`}
                    placeholder="Words in the question, e.g. driving licence"
                    invalid={form.invalid(`answers.${i}.match`)}
                    value={rule.match}
                    onChange={(match) => change(i, { match })}
                  />
                </div>
                <LongInput aria-label={`Answer ${i + 1}`} placeholder="Empty: you are asked" value={rule.answer} onChange={(answer) => change(i, { answer })} />
                <Button variant="ghost" size="icon" aria-label={`Remove answer ${i + 1}`} onClick={() => write(rules.filter((_, j) => j !== i))}>
                  <Trash2Icon />
                </Button>
              </div>
              {shadowed.length > 0 && (
                <p className="text-sm text-amber-700 dark:text-amber-400">“{shadowed.join('”, “')}” is in an answer above, which is used first.</p>
              )}
              {owned && (
                <p className="text-sm text-amber-700 dark:text-amber-400">Work rights, sponsorship and the notice period are answered from the fields above; this answer would win over them.</p>
              )}
              <Problems errors={form.problemsAt(`answers.${i}`)} />
            </div>
          )
        })}
        <Button variant="outline" size="sm" onClick={() => write([...rules, { match: [], answer: '' }])}>
          <PlusIcon /> Add a question
        </Button>
      </div>
      <Field>
        <FieldLabel htmlFor="a-password">Password for accounts on job sites</FieldLabel>
        <Input id="a-password" type="password" autoComplete="new-password" value={d.account_password} onChange={(e) => form.set('account_password', e.target.value)} />
        <FieldDescription>Some sites (Workday, iCIMS) need an account to apply. With a password here, jobbot creates one; without, those forms are handed to you.</FieldDescription>
      </Field>
    </>
  )
}
