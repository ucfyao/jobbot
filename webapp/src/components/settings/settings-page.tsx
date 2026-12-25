import { TriangleAlertIcon } from 'lucide-react'
import { getConfig } from '@/api/client'
import type { SetupItem } from '@/api/types'
import { ThemeToggle } from '@/components/theme-toggle'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { brokenFile } from '@/lib/config-files'
import { ConfigBlocks } from './config-blocks'

interface Props {
  busy: boolean
  setup: SetupItem[]
  at: { id: string } | null // the block to show
  runOpen: boolean // the Run dialog changes the same files: they are read again when it closes
  onSaved: () => void // a saved file may finish a setup step
  onRun: () => void
  onNext: (() => void) | null // the setup step after this page, when it is not done
}

// Finger-sized controls on a touch screen; a mouse keeps the compact ones.
const TOUCH =
  'pointer-coarse:[&_[data-slot=button]]:min-h-11 pointer-coarse:[&_[data-slot=button]]:min-w-11 pointer-coarse:[&_[data-slot=input]]:h-11 pointer-coarse:[&_[data-slot=select-trigger]]:h-11 pointer-coarse:[&_[data-slot=textarea]]:py-2.5'

export function SettingsPage({ busy, setup, at, runOpen, onSaved, onRun, onNext }: Props) {
  const config = useRefreshable(getConfig, [runOpen])
  // A file that does not load says so in its own block.
  const problems = (config.data?.problems ?? []).filter((p) => !brokenFile([p]))
  const state = (id: 'linkedin' | 'gmail', name: string, done: string) => {
    const item = setup.find((i) => i.id === id)
    return item && `${name}: ${item.done ? done : item.detail}`
  }

  return (
    <div className={`mx-auto w-full max-w-3xl space-y-4 ${TOUCH}`}>
      <h1 className="text-lg font-semibold">Settings</h1>
      {problems.length > 0 && (
        <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
          <TriangleAlertIcon />
          <AlertTitle>Config to look at</AlertTitle>
          <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
            <ul className="list-disc pl-4">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      {config.data ? (
        <ConfigBlocks
          config={config.data}
          signIns={[state('linkedin', 'LinkedIn', 'signed in'), state('gmail', 'Gmail', 'connected')].filter(Boolean).join(' · ')}
          busy={busy}
          at={at}
          onSaved={() => {
            config.refresh()
            onSaved()
          }}
          onRun={onRun}
          onNext={onNext}
        />
      ) : (
        <>
          <Skeleton className="h-40" />
          <Skeleton className="h-32" />
        </>
      )}
      <ThemeToggle />
    </div>
  )
}
