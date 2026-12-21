import { ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'
import { tryScreenshotUrl } from '@/api/client'
import type { ApplyTry as Try, GivenAnswer } from '@/api/types'
import { shortError } from '@/lib/activity'
import { LONG_ANSWER, sortAnswers, SOURCE } from '@/lib/answers'
import { formatTime, sentence } from '@/lib/format'
import { cn } from '@/lib/utils'

const RESULT: Record<string, string> = {
  dry_run: 'Filled in, not sent',
  declined: 'Filled in, you chose not to send',
  submitted: 'Sent',
  unconfirmed: 'Sent, no confirmation seen',
}
const SENT = ['submitted', 'unconfirmed']

/** The form as the last go left it. */
export function FormShot({ applicationId, item }: { applicationId: number; item: Try }) {
  const url = tryScreenshotUrl(applicationId, item.id)
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block">
      <img className="w-full rounded-lg border" src={url} alt="The form as it was left" />
    </a>
  )
}

/** What the last go at the application form put in it, the answers that need the person first. Earlier goes are in the history. */
export function ApplyTry({ item }: { item: Try }) {
  const failed = item.result === 'failed'
  // The applier starts its notes with the job ("Acme — Engineer: "), which the page says already.
  const notes = failed ? shortError(item.notes) : item.notes.replace(/^[^\n]{1,200}? — [^\n]{1,200}?: /, '')
  return (
    <div className="space-y-4 wrap-anywhere">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">{RESULT[item.result] ?? sentence(item.result)}</span>
        {item.created_at && ` · ${formatTime(item.created_at)}`}
      </p>
      <AnswerGroups answers={item.answers} heading={SENT.includes(item.result) ? 'Not from your files' : 'Written by jobbot, not from your files'} />
      {notes && <p className="max-w-3xl text-sm whitespace-pre-line text-muted-foreground">{notes}</p>}
    </div>
  )
}

/** Answers by how much they need the person: written by jobbot, then the ones that decide, then the rest folded. */
export function AnswerGroups({ answers, heading }: { answers: GivenAnswer[]; heading: string }) {
  const { check, key, rest } = sortAnswers({ answers })
  return (
    <>
      {check.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">{heading}</h4>
          <Answers answers={check} />
        </div>
      )}
      {key.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">From your files, and they matter</h4>
          <Answers answers={key} />
        </div>
      )}
      {rest.length > 0 && (
        <Fold title={`${rest.length} ${check.length + key.length > 0 ? 'other ' : ''}answer${rest.length === 1 ? '' : 's'}`}>
          <Answers answers={rest} />
        </Fold>
      )}
    </>
  )
}

/** One line that opens what is good to have but seldom needed. */
export function Fold({ title, from = false, children }: { title: string; from?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(from)
  return (
    <div className="space-y-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ChevronRightIcon className={cn('size-4 transition-transform', open && 'rotate-90')} />
        {title}
      </button>
      {open && children}
    </div>
  )
}

function Answers({ answers }: { answers: GivenAnswer[] }) {
  return (
    <dl className="divide-y rounded-lg border text-sm">
      {answers.map((given, index) => {
        const long = given.answer.length > LONG_ANSWER
        return (
          <div key={`${index}-${given.question}`} className={cn('px-3 py-1.5', long ? 'space-y-1' : 'grid grid-cols-5 gap-3')}>
            <dt className="col-span-2 text-muted-foreground">{given.question}</dt>
            <dd className="col-span-3 max-w-3xl break-words">
              {given.answer}
              {given.source in SOURCE && <span className="ml-2 text-xs text-muted-foreground">{SOURCE[given.source]}</span>}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
