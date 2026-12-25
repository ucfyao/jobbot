import { CopyIcon, ShieldAlertIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { installSchedule, removeSchedule } from '@/api/client'
import type { MissingItem, ScheduleView } from '@/api/types'
import { Row, SwitchRow, Ticks } from '@/components/run/run-fields'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import type { Config } from '@/hooks/useConfig'
import { errorText } from '@/lib/format'
import { STEPS, type StepId, titleOf } from '@/lib/steps'
import { cn } from '@/lib/utils'

const DAILY = STEPS.filter((step) => step.id !== 'apply_to_jobs') // it never applies

interface Draft {
  on: boolean
  at: string
  steps: StepId[]
}

function draftOf(s: ScheduleView): Draft {
  const stages = s.stages.length ? s.stages : s.default_stages
  const steps = s.installed ? DAILY.filter((step) => step.stages.some((stage) => stages.includes(stage))).map((step) => step.id) : DAILY.map((step) => step.id)
  return { on: s.installed, at: s.at ?? '08:00', steps }
}

/** How the last run ended, from what launchctl says, such as "last exit code = 0"; nothing when it went well. */
function lastRun(lastExit: string): string | undefined {
  if (lastExit.includes('never exited')) return 'Not run yet'
  const code = /= (-?\d+)/.exec(lastExit)?.[1]
  return code && code !== '0' ? `The last run failed (code ${code})` : undefined
}

/** The daily run: a macOS launch agent (elsewhere, a command to run once), not a config key. Each change installs it again. */
export function DailyRun({ schedule, onChange, config, missing: all, stageNeeds }: { schedule: ScheduleView | null; onChange: () => void; config: Config; missing: MissingItem[]; stageNeeds: Record<string, string[]> }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const key = JSON.stringify(schedule)
  useEffect(() => setDraft(schedule ? draftOf(schedule) : null), [key]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!schedule || !draft) return <Skeleton className="h-40" />
  // Only what its own steps need: a phone number, say, is for forms, and it never fills one in.
  const stages = DAILY.filter((step) => draft.steps.includes(step.id)).flatMap((step) => step.stages)
  const missing = all.filter((item) => stages.some((stage) => stageNeeds[stage]?.includes(item.key))).length
  const unready = missing > 0 && (
    <p className={cn('mb-3 text-sm', draft.on || !schedule.supported ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground')}>
      {missing} detail{missing === 1 ? '' : 's'} still to fill in: until then each daily run stops before it starts, and the brief says why.
    </p>
  )
  if (!schedule.supported)
    return (
      <div>
        {unready}
        <Row title={schedule.by_hand_how ?? 'Schedule it yourself'} layout="wide">
          <code className="block overflow-x-auto rounded-md bg-muted p-3 text-xs break-all whitespace-pre-wrap">{schedule.by_hand}</code>
        </Row>
      </div>
    )
  const was = draftOf(schedule)

  async function save(next: Draft, undone = false) {
    if (JSON.stringify(next) === JSON.stringify(was) && !undone) return
    setDraft(next)
    setSaving(true)
    const undo = undone ? null : { label: 'Undo', onClick: () => void save(was, true) }
    try {
      if (next.on) {
        await installSchedule(next.at, DAILY.filter((step) => next.steps.includes(step.id)).flatMap((step) => step.stages))
        toast.success(`jobbot runs every day at ${next.at}`, { id: 'schedule', duration: 6000, action: undo })
      } else {
        await removeSchedule()
        toast.success('The daily run is off', { id: 'schedule', duration: 6000, action: undo })
      }
      onChange()
    } catch (error) {
      setDraft(was)
      toast.error(errorText(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      {unready}
      <Row title="Run every day" help="Adds a background item to this Mac. It runs only while you are logged in, and never applies." hint={schedule.installed && lastRun(schedule.last_exit)} layout="switch">
        <Switch checked={draft.on} disabled={saving} onCheckedChange={(on) => void save({ ...draft, on })} aria-label="Run every day" />
      </Row>
      {draft.on && (
        <>
          <Row title="Time">
            <Input type="time" aria-label="Time" value={draft.at} disabled={saving} onChange={(e) => e.target.value && setDraft({ ...draft, at: e.target.value })} onBlur={() => void save(draft)} />
          </Row>
          <Row title="Steps">
            {/* One step stays: with none there is nothing to run. */}
            <Ticks label="Steps" options={DAILY.map(({ id }) => ({ id, title: titleOf(id) }))} ticked={draft.steps} disabled={(id) => saving || String(draft.steps) === id} onChange={(steps) => void save({ ...draft, steps })} />
          </Row>
          {config.view?.settings && <SwitchRow config={config} path="notify.macos" value={config.view.settings.notify.macos} title="Notify me after a run" explain />}
        </>
      )}
      {draft.on && schedule.guarded.length > 0 && (
        <Alert className="mt-3 border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
          <ShieldAlertIcon />
          <AlertTitle>macOS needs your permission for this</AlertTitle>
          <AlertDescription className="min-w-0 space-y-2 break-words text-amber-900/80 dark:text-amber-200/80">
            <p>jobbot is in a folder macOS protects. Add this file under System Settings → Privacy &amp; Security → Full Disk Access.</p>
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
