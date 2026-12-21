import { CheckIcon, XIcon } from 'lucide-react'
import { screenshotUrl } from '@/api/client'
import type { Answer, Decision } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'

/** Something the running task waits on the person for: a sign-in, a form question, a send. */
export function DecisionCard({ decision, onAnswer }: { decision: Decision; onAnswer: (value: Answer) => void }) {
  if (decision.kind === 'signin') {
    return (
      <Card className="gap-3 border-amber-500/50 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">Sign in</CardTitle>
          <CardDescription>{decision.question}</CardDescription>
        </CardHeader>
        <CardContent className="px-4 text-sm text-muted-foreground">
          Password, two-factor and email checks are all yours to do in that window. The session is kept for the next runs.
        </CardContent>
        <CardFooter className="px-4">
          <Button size="sm" onClick={() => onAnswer('continue')}>I have signed in</Button>
        </CardFooter>
      </Card>
    )
  }
  if (decision.kind === 'manual') {
    return (
      <Card className="gap-3 border-amber-500/50 py-4">
        <CardHeader className="px-4">
          <CardTitle className="text-sm">Needs your answer</CardTitle>
          <CardDescription>{decision.question}</CardDescription>
        </CardHeader>
        <CardContent className="px-4 text-sm text-muted-foreground">
          Fill it in the browser window jobbot opened, then continue.
        </CardContent>
        <CardFooter className="gap-2 px-4">
          <Button size="sm" onClick={() => onAnswer('continue')}>Continue</Button>
          <Button size="sm" variant="outline" onClick={() => onAnswer('later')}>Later</Button>
          <Button size="sm" variant="ghost" onClick={() => onAnswer('skip')}>Skip this job</Button>
        </CardFooter>
      </Card>
    )
  }
  const fields = Object.entries(decision.fields)
  return (
    <Card className="gap-3 border-amber-500 py-4 ring-1 ring-amber-500/30">
      <CardHeader className="px-4">
        <CardTitle className="text-sm">Send this application?</CardTitle>
        <CardDescription>{decision.summary}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 px-4">
        {fields.length > 0 && (
          <dl className="divide-y rounded-lg border text-sm">
            {fields.map(([question, value]) => (
              <div key={question} className="grid grid-cols-5 gap-3 px-3 py-1.5">
                <dt className="col-span-2 text-muted-foreground">{question}</dt>
                <dd className="col-span-3 break-words">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {decision.has_screenshot && (
          <a href={screenshotUrl(decision.id)} target="_blank" rel="noreferrer" className="block">
            <img className="max-h-80 w-full rounded-lg border object-cover object-top" src={screenshotUrl(decision.id)} alt="The filled form" />
          </a>
        )}
      </CardContent>
      <CardFooter className="gap-2 px-4">
        <Button size="sm" onClick={() => onAnswer('send')}>
          <CheckIcon /> Send
        </Button>
        <Button size="sm" variant="outline" onClick={() => onAnswer('decline')}>
          <XIcon /> Don't send
        </Button>
      </CardFooter>
    </Card>
  )
}
