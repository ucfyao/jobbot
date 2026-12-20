import { tryScreenshotUrl } from '@/api/client'
import type { ApplyTry } from '@/api/types'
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

function heading(item: ApplyTry) {
  const when = item.created_at ? `${formatTime(item.created_at)} · ` : ''
  return `${when}${RESULT[item.result] ?? sentence(item.result)}${item.steps ? ` · ${item.steps} steps` : ''}`
}

/** What the last go at the application form put in it, so a dry run can be checked before a real send. */
export function ApplyTries({ applicationId, tries }: { applicationId: number; tries: ApplyTry[] }) {
  const [last, ...older] = tries
  if (!last) return null
  const toCheck = last.answers.filter((a) => !(a.source in SOURCE)).length
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{heading(last)}</p>
      {last.notes && <p className="text-sm whitespace-pre-line text-muted-foreground">{last.notes}</p>}
      {last.answers.length > 0 && (
        <>
          {toCheck > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-300">
              {toCheck} answer{toCheck === 1 ? '' : 's'} not from your files: check them before a real send.
            </p>
          )}
          <dl className="divide-y rounded-lg border text-sm">
            {last.answers.map((given, index) => {
              const known = SOURCE[given.source]
              return (
                <div key={`${index}-${given.question}`} className="grid grid-cols-5 gap-3 px-3 py-1.5">
                  <dt className="col-span-2 text-muted-foreground">{given.question}</dt>
                  <dd className="col-span-3 break-words">
                    {given.answer}
                    <span className={cn('ml-2 text-xs', known ? 'text-muted-foreground' : 'text-amber-700 dark:text-amber-300')}>
                      {known ?? 'check'}
                    </span>
                  </dd>
                </div>
              )
            })}
          </dl>
        </>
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
