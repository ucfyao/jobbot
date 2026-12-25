import { ChevronRightIcon } from 'lucide-react'
import { useState } from 'react'
import { getUsage } from '@/api/client'
import type { ConfigView, SettingsValues } from '@/api/types'
import type { Config } from '@/hooks/useConfig'
import { useRefreshable } from '@/hooks/useRefreshable'
import { callText, routing } from '@/lib/models'
import { MODEL_STAGES, type StepId } from '@/lib/steps'
import { cn } from '@/lib/utils'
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
    <section aria-label="Models and limits" className="mt-3 border-t pt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="-mx-2 flex min-h-9 w-[calc(100%+1rem)] items-center gap-1.5 rounded-lg px-2 text-left text-sm hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:min-h-11">
        <ChevronRightIcon className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')} />
        Models and limits
        {!open && <span className="ml-auto truncate text-xs text-muted-foreground">{callText(program, model)}</span>}
      </button>
      {open && <Rows step={step} config={config} />}
    </section>
  )
}

function Rows({ step, config }: { step: StepId; config: Config }) {
  const usage = useRefreshable(getUsage)
  return (
    <div className="pt-2 pb-1">
      <ModelRows steps={[step]} config={config} usage={usage.data} />
    </div>
  )
}
