import { SendIcon } from 'lucide-react'
import { screenshotUrl } from '@/api/client'
import type { Answer, Decision } from '@/api/types'
import { AnswerGroups, Fold } from '@/components/apply-tries'
import { Button } from '@/components/ui/button'

/** The filled form, before it goes: the answers to look at first. `SendBar` below it has the buttons. */
export function SendCheck({ decision }: { decision: Decision }) {
  const answers = Object.entries(decision.fields).map(([question, answer]) => ({ question, answer, source: decision.sources[question] ?? 'agent' }))
  const shot = screenshotUrl(decision.id)
  return (
    <div className="space-y-4 wrap-anywhere">
      <AnswerGroups answers={answers} heading="Check these: they are not from your files" />
      {decision.has_screenshot && (
        <Fold title="The filled form">
          <a href={shot} target="_blank" rel="noreferrer" className="block">
            <img className="w-full rounded-lg border" src={shot} alt="The filled form" />
          </a>
        </Fold>
      )}
      <p className="max-w-3xl text-sm whitespace-pre-line text-muted-foreground">{decision.summary}</p>
    </div>
  )
}

/** Always in view under the answers, however long they are. */
export function SendBar({ company, sending, onAnswer }: { company: string; sending: boolean; onAnswer: (value: Answer) => void }) {
  return (
    <div role="group" aria-label="Send this application?" className="flex shrink-0 flex-wrap items-center gap-2 border-t bg-background px-4 py-3 lg:px-6">
      <p className="mr-auto text-sm max-lg:w-full">{sending ? `Sending it to ${company}…` : 'Nothing is sent yet.'}</p>
      <Button variant="outline" className="max-lg:h-11 max-lg:flex-1" disabled={sending} onClick={() => onAnswer('decline')}>
        Don't send
      </Button>
      <Button className="max-lg:h-11 max-lg:flex-1" disabled={sending} onClick={() => onAnswer('send')}>
        <SendIcon /> Send to {company.length > 24 ? 'the company' : company}
      </Button>
    </div>
  )
}
