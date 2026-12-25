import { useEffect, useRef, useState } from 'react'
import { getUsage } from '@/api/client'
import type { ConfigView, SettingsValues } from '@/api/types'
import { Button } from '@/components/ui/button'
import type { Config } from '@/hooks/useConfig'
import { useRefreshable } from '@/hooks/useRefreshable'
import { callText, routing } from '@/lib/models'
import { MODEL_STAGES, type StepId } from '@/lib/steps'
import { ModelRows } from './model-rows'

interface Props {
  step: StepId
  config: Config
  settings: SettingsValues
}

/** Under the settings of a step: the models it uses, closed until asked for. The same settings as on the Models and limits page. */
export function StepModels({ step, config, settings }: Props) {
  const [open, setOpen] = useState(false)
  const recommended: ConfigView['recommended_models'] = config.view?.recommended_models ?? {}
  const main = MODEL_STAGES.find((stage) => stage.step === step && stage.main)
  const { program, model } = routing(settings, recommended, main?.id ?? '')
  return (
    <section aria-label="Models and limits" className="py-1.5">
      {/* One line on a phone too: the value is short. */}
      <div className="flex items-center gap-3 text-sm">
        <span className="shrink-0 sm:w-48">Models and limits</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground max-sm:text-right">{callText(program, model)}</span>
        <Button variant="outline" aria-expanded={open} aria-label={open ? undefined : 'Change models and limits'} onClick={() => setOpen(!open)}>
          {open ? 'Done' : 'Change'}
        </Button>
      </div>
      {open && <Rows step={step} config={config} />}
    </section>
  )
}

function Rows({ step, config }: { step: StepId; config: Config }) {
  const usage = useRefreshable(getUsage)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest' }) // it opens at the bottom of the pane, often out of sight
  }, [])
  return (
    <div ref={box} className="pt-3 pb-1">
      <ModelRows steps={[step]} config={config} usage={usage.data} />
    </div>
  )
}
