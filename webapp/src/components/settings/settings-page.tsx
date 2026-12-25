import { GaugeIcon, PlugIcon, TriangleAlertIcon, UserIcon } from 'lucide-react'
import type { MissingItem } from '@/api/types'
import { PageLink } from '@/components/page-link'
import { ThemeToggle } from '@/components/theme-toggle'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import { useConfig } from '@/hooks/useConfig'
import { brokenFile } from '@/lib/config-files'
import { cn } from '@/lib/utils'
import { hashOf, type SettingsTab, type View } from '@/lib/view'
import { AboutYou } from './about-you'
import { TOUCH } from './form-kit'
import { IntegrationsSettings } from './integrations-settings'
import { ModelsSettings } from './models-settings'

const TABS: { id: SettingsTab; title: string; icon: React.ReactNode }[] = [
  { id: 'profile', title: 'About you', icon: <UserIcon /> },
  { id: 'models', title: 'Models and limits', icon: <GaugeIcon /> },
  { id: 'integrations', title: 'Integrations', icon: <PlugIcon /> },
]

interface Props {
  busy: boolean
  view: View
  onGo: (change: Partial<View>) => void
  missing: MissingItem[]
  at: { id: string } | null // the field or block to go to
  runOpen: boolean // the Run dialog changes the same files: they are read again when it closes
  onSaved: () => void // a saved file may finish a setup step
  guide: React.ReactNode // the next step of the setup
}

export function SettingsPage({ busy, view, onGo, missing, at, runOpen, onSaved, guide }: Props) {
  const config = useConfig(!runOpen, onSaved)
  const tab = view.settings
  // A file that does not load says so in its own block.
  const problems = (config.view?.problems ?? []).filter((p) => !brokenFile([p]))

  // On a wide window the tabs (11rem), the gap (2.5rem) and the content (56rem) sit in the middle together.
  return (
    <div className={cn('flex w-full flex-col gap-6 lg:mx-auto lg:max-w-[69.5rem] lg:flex-row lg:gap-10', TOUCH)}>
      {/* On a narrow screen the tabs come first and the theme last. */}
      <div className="contents lg:sticky lg:top-0 lg:block lg:w-44 lg:shrink-0 lg:self-start">
        <nav aria-label="Settings" className="-mx-1 flex gap-1 lg:mx-0 lg:flex-col">
          {TABS.map((t) => (
            <PageLink
              key={t.id}
              href={hashOf({ ...view, tab: 'settings', settings: t.id })}
              aria-current={tab === t.id ? 'page' : undefined}
              onGo={() => onGo({ settings: t.id })}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:text-muted-foreground',
                tab === t.id && 'bg-foreground/8 font-medium hover:bg-foreground/8 [&_svg]:text-foreground',
              )}
            >
              {t.icon}
              {t.title}
            </PageLink>
          ))}
        </nav>
        <ThemeToggle className="order-last border-t pt-4 lg:mt-6" />
      </div>

      <div className="min-w-0 flex-1 space-y-6 lg:max-w-4xl">
        <h1 className="sr-only">{TABS.find((t) => t.id === tab)?.title}</h1>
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
        {tab === 'integrations' ? (
          <IntegrationsSettings busy={busy} />
        ) : config.view && tab === 'models' ? (
          <ModelsSettings config={config} busy={busy} />
        ) : config.view ? (
          <AboutYou config={config} view={config.view} missing={missing} at={at} guide={guide} />
        ) : (
          <div className="space-y-4">
            <Skeleton className="h-40" />
            <Skeleton className="h-32" />
          </div>
        )}
      </div>
    </div>
  )
}
