import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import type { AnswerRule, AnswersValues, FieldProblem } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LongInput, Problems, Section, TagInput, type useConfigForm } from './form-kit'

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
  const move = (i: number, by: -1 | 1) => {
    const next = [...rules]
    ;[next[i], next[i + by]] = [next[i + by], next[i]]
    write(next)
  }
  const firstUse = new Map<string, number>()
  rules.forEach((rule, i) =>
    rule.match.forEach((word) => {
      const key = word.trim().toLowerCase()
      if (key && !firstUse.has(key)) firstUse.set(key, i)
    }),
  )

  return (
    <div id="fixed-answers">
      <Section
        title="Other answers for forms"
        description="Answers to application form questions, checked from the top: the first rule with one of its keywords in the question answers it, before anything else. A question no rule answers is asked of you, so leaving these empty is safe."
      >
        <div className="space-y-3">
          {rules.map((rule, i) => {
            if (i === salaryRule(rules)) return null // shown as Expected salary
            const shadowed = rule.match.filter((word) => (firstUse.get(word.trim().toLowerCase()) ?? i) < i)
            const owned = rule.match.some((word) => PROFILE_OWNS.some((part) => word.toLowerCase().includes(part)))
            return (
              <div key={i} className="space-y-2 rounded-lg border p-3">
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
                  <TagInput
                    aria-label={`Keywords of answer ${i + 1}`}
                    placeholder="Keywords, e.g. notice period"
                    invalid={form.invalid(`answers.${i}.match`)}
                    value={rule.match}
                    onChange={(match) => change(i, { match })}
                  />
                  <LongInput aria-label={`Answer ${i + 1}`} placeholder="Not set: you will be asked" value={rule.answer} onChange={(answer) => change(i, { answer })} />
                  <div className="flex gap-1">
                    <Button variant="ghost" size="icon" aria-label={`Move answer ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUpIcon />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label={`Move answer ${i + 1} down`} disabled={i === rules.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDownIcon />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label={`Remove answer ${i + 1}`} onClick={() => write(rules.filter((_, j) => j !== i))}>
                      <Trash2Icon />
                    </Button>
                  </div>
                </div>
                <Label className="flex items-center gap-2 text-sm font-normal">
                  <Checkbox checked={rule.sensitive} onCheckedChange={(on) => change(i, { sensitive: on === true })} />
                  Never guessed (visa, salary, demographics): taken from here only
                </Label>
                {!rule.answer.trim() && <p className="text-xs text-muted-foreground">Not set: forms ask you this one.</p>}
                {shadowed.length > 0 && (
                  <p className="text-sm text-amber-700 dark:text-amber-400">“{shadowed.join('”, “')}” is in an answer above, which is used first.</p>
                )}
                {owned && (
                  <p className="text-sm text-amber-700 dark:text-amber-400">Work rights, sponsorship and the notice period are answered from the fields above; this rule would win over them.</p>
                )}
                <Problems errors={form.problemsAt(`answers.${i}`)} />
              </div>
            )
          })}
          <Button variant="outline" size="sm" onClick={() => write([...rules, { match: [], answer: '', sensitive: false }])}>
            <PlusIcon /> Add a question
          </Button>
        </div>
        <Field>
          <FieldLabel htmlFor="a-password">Password for accounts on job sites</FieldLabel>
          <Input id="a-password" type="password" autoComplete="new-password" value={d.account_password} onChange={(e) => form.set('account_password', e.target.value)} />
          <FieldDescription>Some sites (Workday, iCIMS) need an account to apply. With a password here, jobbot creates one; without, those forms are handed to you.</FieldDescription>
        </Field>
      </Section>
    </div>
  )
}
