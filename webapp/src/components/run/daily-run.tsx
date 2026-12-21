import { CopyIcon, Loader2Icon, ShieldAlertIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { installSchedule, removeSchedule } from '@/api/client'
import type { ScheduleView } from '@/api/types'
import { Row } from '@/components/run/run-fields'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { errorText } from '@/lib/format'
import { DEFAULT_CHOICE, STEPS, type StepId } from '@/lib/steps'

const DAILY = STEPS.filter((step) => step.id !== 'apply') // it never applies

interface Draft {
  on: boolean
  at: string
  steps: StepId[]
}

function draftOf(s: ScheduleView): Draft {
  const stages = s.stages.length ? s.stages : s.default_stages
  const steps = s.installed ? DAILY.filter((step) => step.stages.some((stage) => stages.includes(stage))).map((step) => step.id) : DEFAULT_CHOICE.steps
  return { on: s.installed, at: s.at ?? '08:00', steps }
}

/** The daily run: a macOS launch agent (or a cron line elsewhere), not a config key. Each save installs it again. */
export function DailyRun({ schedule, onChange }: { schedule: ScheduleView | null; onChange: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const key = JSON.stringify(schedule)
  useEffect(() => setDraft(schedule ? draftOf(schedule) : null), [key]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!schedule || !draft) return <Skeleton className="h-40" />
  if (!schedule.supported)
    return (
      <Row title="Add this line with crontab -e" wide>
        <code className="block overflow-x-auto rounded-md bg-muted p-3 text-xs">{schedule.cron_line}</code>
      </Row>
    )
  const was = draftOf(schedule)
  const dirty = draft.on !== was.on || (draft.on && (draft.at !== was.at || String(draft.steps) !== String(was.steps)))

  async function save(next: Draft) {
    setSaving(true)
    try {
      if (next.on) {
        await installSchedule(next.at, DAILY.filter((step) => next.steps.includes(step.id)).flatMap((step) => step.stages))
        toast.success(`jobbot runs every day at ${next.at}`)
      } else {
        await removeSchedule()
        toast.success('The daily run is off')
      }
      onChange()
    } catch (error) {
      toast.error(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="divide-y">
      <Row title="Run every day" hint={schedule.installed && schedule.last_exit ? `Only while you are logged in · ${schedule.last_exit}` : 'Only while you are logged in to this Mac'}>
        <Switch checked={draft.on} onCheckedChange={(on) => setDraft({ ...draft, on })} aria-label="Run every day" />
      </Row>
      {draft.on && (
        <>
          <Row title="Time">
            <Input type="time" aria-label="Time" value={draft.at} onChange={(e) => e.target.value && setDraft({ ...draft, at: e.target.value })} />
          </Row>
          <Row title="Steps" hint="The daily run's own, apart from the ticks for a run you start." wide>
            <div className="grid gap-x-4 sm:grid-cols-2">
              {DAILY.map((step) => (
                <Label key={step.id} className="min-h-9 cursor-pointer gap-3 font-normal">
                  <Checkbox
                    checked={draft.steps.includes(step.id)}
                    onCheckedChange={() => setDraft({ ...draft, steps: DAILY.map((s) => s.id).filter((id) => (id === step.id) !== draft.steps.includes(id)) })}
                  />
                  {step.title}
                </Label>
              ))}
            </div>
          </Row>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3 py-3">
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">
          Saving installs a macOS launch agent (<code>com.jobbot.run</code>). It uses your subscription within the daily limits.
          <br />
          Logs: <span className="break-all">{schedule.logs}</span>
        </p>
        <Button size="sm" disabled={!dirty || saving || (draft.on && draft.steps.length === 0)} onClick={() => save(draft)}>
          {saving && <Loader2Icon className="animate-spin" />} Save
        </Button>
      </div>
      {draft.on && schedule.guarded.length > 0 && (
        <Alert className="mt-3 border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
          <ShieldAlertIcon />
          <AlertTitle>macOS needs your permission for this</AlertTitle>
          <AlertDescription className="min-w-0 space-y-2 break-words text-amber-900/80 dark:text-amber-200/80">
            <p className="[overflow-wrap:anywhere]">
              jobbot lives in a folder macOS protects ({schedule.guarded.map((g) => g.replace(/^\/Users\/[^/]+/, '~')).join(', ')}). A scheduled run cannot read it until you give Full Disk Access to its Python: System
              Settings → Privacy &amp; Security → Full Disk Access → + → this file.
            </p>
            <div className="flex w-full min-w-0 items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-background/60 px-2 py-1 text-xs">{schedule.python}</code>
              <Button size="icon-sm" variant="ghost" aria-label="Copy path" onClick={() => navigator.clipboard.writeText(schedule.python).then(() => toast.success('Path copied'))}>
                <CopyIcon />
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
