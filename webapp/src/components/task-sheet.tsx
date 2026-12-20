import { CheckIcon, Loader2Icon, PlayIcon, SendIcon, XIcon } from 'lucide-react'
import { useState } from 'react'
import { answer, screenshotUrl, startApply, startRun } from '@/api/client'
import type { Answer, Decision, TaskState } from '@/api/types'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ConfigErrors } from '@/components/setup-checklist'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { errorText, formatTime } from '@/lib/format'

const STAGES = ['discover', 'enrich', 'score', 'draft', 'cover', 'track']
const DEFAULT_STAGES = ['discover', 'enrich', 'score', 'draft', 'track']

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  task: TaskState | null
  onChange: () => void
  onError: (message: string) => void
  /** Config that would make a run fail: shown here, and Run and Apply wait until it is fixed. */
  configErrors: string[]
  onFixConfig: () => void
}

export function TaskSheet({ open, onOpenChange, task, onChange, onError, configErrors, onFixConfig }: Props) {
  const [stages, setStages] = useState<string[]>(DEFAULT_STAGES)
  const [live, setLive] = useState(false)
  const [limit, setLimit] = useState(5)
  const busy = task?.running ?? false
  const blocked = configErrors.length > 0

  async function act(action: () => Promise<unknown>) {
    try {
      await action()
    } catch (e) {
      onError(errorText(e))
    }
    onChange()
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-xl">
        <SheetHeader className="border-b p-6">
          <SheetTitle>Run</SheetTitle>
          <SheetDescription>One task at a time. Applying never sends without your click here.</SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-4 p-6">
            <ConfigErrors errors={configErrors} onFix={onFixConfig} />
            {task?.decisions.map((decision) => (
              <DecisionCard key={decision.id} decision={decision} onAnswer={(value) => act(() => answer(decision.id, value))} />
            ))}

            <Card className="gap-4 py-4">
              <CardHeader className="px-4">
                <CardTitle className="text-sm">Pipeline stages</CardTitle>
                <CardDescription>Find, read, score and tailor. Stages that call the model use quota.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-3 gap-3 px-4">
                {STAGES.map((stage) => (
                  <Label key={stage} className="cursor-pointer font-normal">
                    <Checkbox
                      disabled={busy}
                      checked={stages.includes(stage)}
                      onCheckedChange={() => setStages((s) => (s.includes(stage) ? s.filter((x) => x !== stage) : [...s, stage]))}
                    />
                    {stage}
                  </Label>
                ))}
              </CardContent>
              <CardFooter className="px-4">
                <Button size="sm" disabled={busy || blocked || stages.length === 0} onClick={() => act(() => startRun(stages))}>
                  <PlayIcon /> Run stages
                </Button>
              </CardFooter>
            </Card>

            <Card className="gap-4 py-4">
              <CardHeader className="px-4">
                <CardTitle className="text-sm">Apply to ready applications</CardTitle>
                <CardDescription>
                  A dry run fills each form and stops at the send button. Turn on sending to be asked before each one.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-center gap-6 px-4">
                <Label className="cursor-pointer font-normal">
                  <Switch disabled={busy} checked={live} onCheckedChange={setLive} />
                  Send after I confirm
                </Label>
                <Label className="font-normal">
                  At most
                  <Input
                    type="number"
                    min={1}
                    max={50}
                    disabled={busy}
                    className="h-8 w-16"
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value) || 1)}
                  />
                </Label>
              </CardContent>
              <CardFooter className="px-4">
                <Button size="sm" variant={live ? 'default' : 'outline'} disabled={busy || blocked} onClick={() => act(() => startApply(!live, limit))}>
                  {live ? <SendIcon /> : <PlayIcon />}
                  {live ? 'Apply' : 'Dry run'}
                </Button>
              </CardFooter>
            </Card>

            {task && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm">
                  {task.running && <Loader2Icon className="size-4 animate-spin" />}
                  <span className="font-medium">{task.label}</span>
                  <span className="text-muted-foreground">
                    {task.running ? 'running' : `finished ${task.finished_at ? formatTime(task.finished_at) : ''}`}
                  </span>
                </div>
                {task.error && (
                  <Alert variant="destructive">
                    <AlertDescription>{task.error}</AlertDescription>
                  </Alert>
                )}
                {task.lines.length > 0 && (
                  <pre className="max-h-72 overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                    {task.lines.join('\n')}
                  </pre>
                )}
              </div>
            )}
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  )
}

function DecisionCard({ decision, onAnswer }: { decision: Decision; onAnswer: (value: Answer) => void }) {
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
