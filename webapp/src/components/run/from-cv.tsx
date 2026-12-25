import { Loader2Icon, SparklesIcon } from 'lucide-react'
import { toast } from 'sonner'
import { IconAction } from '@/components/settings/icon-action'
import type { Config } from '@/hooks/useConfig'

interface Props {
  config: Config
  label: string
  of: string
  busy: boolean
  onClick: () => void
}

/** Has the AI propose something from the person's CVs. Without one it stays in reach, to say what is missing. */
export function FromCv({ config, label, of, busy, onClick }: Props) {
  const hasCv = config.view?.files.some((f) => f.name.startsWith('masters/') && f.exists)
  const missing = 'Add your CV in Settings first'
  return (
    <IconAction
      label={busy ? 'Writing…' : hasCv ? label : missing}
      of={of}
      icon={busy ? <Loader2Icon className="animate-spin motion-reduce:animate-none" /> : <SparklesIcon />}
      aria-disabled={busy || !hasCv}
      className="aria-disabled:cursor-default aria-disabled:opacity-50"
      onClick={() => {
        if (busy) return
        if (hasCv) onClick()
        else toast.info(missing)
      }}
    />
  )
}
