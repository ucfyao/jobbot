import { ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'
import { tryScreenshotUrl } from '@/api/client'
import type { ApplyTry, GivenAnswer } from '@/api/types'
import { formatTime, sentence } from '@/lib/format'
import { cn } from '@/lib/utils'

// Answers jobbot can trace to the person's own files; the rest the form agent worked out or guessed.
const SOURCE: Record<string, string> = { rule: 'answers.yaml', config: 'profile', cover: 'cover letter', human: 'you' }

const RESULT: Record<string, string> = {
  dry_run: 'Dry run: filled, not sent',
  declined: 'Filled, you chose not to send',
  submitted: 'Sent',
  unconfirmed: 'Sent, no confirmation seen',
}

/** The answers that did not come from the person's files. */
export const answersToCheck = (item: ApplyTry) => item.answers.filter((a) => !(a.source in SOURCE))

function heading(item: ApplyTry) {
  const when = item.created_at ? `${formatTime(item.created_at)} · ` : ''
  return `${when}${RESULT[item.result] ?? sentence(item.result)}${item.steps ? ` · ${item.steps} steps` : ''}`
}

/** What the last go at the application form put in it, so a dry run can be checked before a real send. */
export function ApplyTries({ applicationId, tries }: { applicationId: number; tries: ApplyTry[] }) {
  const [showKnown, setShowKnown] = useState(false)
  const [last, ...older] = tries
  if (!last) return null
  const toCheck = answersToCheck(last)
  const known = last.answers.filter((a) => a.source in SOURCE)
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{heading(last)}</p>
      {last.notes && <p className="text-sm whitespace-pre-line text-muted-foreground">{last.notes}</p>}
      {toCheck.length > 0 && (
        <>
          <p className="text-sm text-amber-700 dark:text-amber-300">
            {toCheck.length === 1 ? 'This answer is' : `These ${toCheck.length} answers are`} not from your files. Check before you send:
          </p>
          <Answers answers={toCheck} />
        </>
      )}
      {known.length > 0 && (
        <div className="space-y-2">
          <button
            type="button"
            aria-expanded={showKnown}
            onClick={() => setShowKnown(!showKnown)}
            className="flex cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          >
            <ChevronRightIcon className={cn('size-4 transition-transform', showKnown && 'rotate-90')} />
            {known.length} answer{known.length === 1 ? '' : 's'} from your files
          </button>
          {showKnown && <Answers answers={known} />}
        </div>
      )}
      {last.has_screenshot && (
        <a href={tryScreenshotUrl(applicationId, last.id)} target="_blank" rel="noreferrer" className="block">
          <img className="max-h-80 w-full rounded-lg border object-cover object-top" src={tryScreenshotUrl(applicationId, last.id)} alt="The form as it was left" />
        </a>
      )}
      {older.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {older.map((item) => (
            <li key={item.id}>
              {heading(item)}
              {item.notes && `: ${item.notes}`}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Answers({ answers }: { answers: GivenAnswer[] }) {
  return (
    <dl className="divide-y rounded-lg border text-sm">
      {answers.map((given, index) => (
        <div key={`${index}-${given.question}`} className="grid grid-cols-5 gap-3 px-3 py-1.5">
          <dt className="col-span-2 text-muted-foreground">{given.question}</dt>
          <dd className="col-span-3 break-words">
            {given.answer}
            {given.source in SOURCE && <span className="ml-2 text-xs text-muted-foreground">{SOURCE[given.source]}</span>}
          </dd>
        </div>
      ))}
    </dl>
  )
}
