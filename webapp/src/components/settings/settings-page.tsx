import { PlugIcon, TriangleAlertIcon, UserIcon } from 'lucide-react'
import { getConfig } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useRefreshable } from '@/hooks/useRefreshable'
import { brokenFile } from '@/lib/config-files'
import { cn } from '@/lib/utils'
import { hashOf, type SettingsTab, type View } from '@/lib/view'
import { PageLink } from '@/components/page-link'
import { ThemeToggle } from '@/components/theme-toggle'
import { IntegrationsSettings } from './integrations-settings'
import { ProfileSettings } from './profile-settings'

const TABS: { id: SettingsTab; title: string; description: string; icon: React.ReactNode }[] = [
  { id: 'profile', title: 'About you', description: 'Every CV, cover letter and application form is written from this.', icon: <UserIcon /> },
  { id: 'integrations', title: 'Integrations', description: 'Sign-ins jobbot applies with, and Gmail for replies.', icon: <PlugIcon /> },
]

interface Props {
  busy: boolean
  view: View
  onGo: (change: Partial<View>) => void
  onSaved: () => void // a saved file may finish a setup step
  onFix: () => void // to the files the Run dialog edits, when one does not load
  onNext: (() => void) | null // the setup step after About you, when it is not done
}

export function SettingsPage({ busy, view, onGo, onSaved, onFix, onNext }: Props) {
  const config = useRefreshable(getConfig)
  const saved = () => {
    config.refresh()
    onSaved()
  }
  const data = config.data
  const tab = view.settings
  const current = TABS.find((t) => t.id === tab) ?? TABS[0]
  // The page shows the files of its own that do not load in their place.
  const problems = (data?.problems ?? []).filter((p) => brokenFile([p])?.page !== 'about')

  return (
    <div className="flex w-full flex-col gap-6 lg:flex-row lg:gap-10">
      {/* On a narrow screen the pages come first and the theme last. */}
      <div className="contents lg:sticky lg:top-0 lg:block lg:w-48 lg:shrink-0 lg:self-start">
        <nav aria-label="Settings" className="-mx-1 flex flex-wrap gap-1 lg:mx-0 lg:flex-col">
          {TABS.map((t) => (
            <PageLink
              key={t.id}
              href={hashOf({ ...view, tab: 'settings', settings: t.id })}
              aria-current={tab === t.id ? 'page' : undefined}
              onGo={() => onGo({ settings: t.id })}
              className={cn(
                'flex items-center gap-2 rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&_svg]:size-4 [&_svg]:text-muted-foreground',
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
        <div>
          <h1 className="text-lg font-semibold">{current.title}</h1>
          <p className="text-sm text-muted-foreground">{current.description}</p>
        </div>

        {tab === 'profile' && problems.length > 0 && (
          <Alert className="border-amber-500/40 bg-amber-500/5 text-amber-900 dark:text-amber-200">
            <TriangleAlertIcon />
            <AlertTitle>Config to look at</AlertTitle>
            <AlertDescription className="text-amber-900/80 dark:text-amber-200/80">
              <ul className="list-disc pl-4">
                {problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              {brokenFile(problems) && (
                <Button size="sm" variant="outline" className="mt-2" onClick={onFix}>
                  Fix it
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}

        {!data && tab === 'profile' && (
          <div className="space-y-4">
            <Skeleton className="h-40" />
            <Skeleton className="h-32" />
          </div>
        )}
        {data && tab === 'profile' && (
          <ProfileSettings values={data.profile} answers={data.answers} cvs={data.files.filter((f) => f.name.startsWith('masters/') && f.exists).map((f) => f.name)} onSaved={saved} onNext={onNext} />
        )}
        {tab === 'integrations' && <IntegrationsSettings busy={busy} />}
      </div>
    </div>
  )
}
