import { BriefcaseBusinessIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { PageLink } from '@/components/page-link'
import { PAGE_X } from '@/lib/layout'
import { cn } from '@/lib/utils'
import { hashOf, type Tab, type View } from '@/lib/view'

const TABS: { id: Tab; title: string }[] = [
  { id: 'applications', title: 'Applications' },
  { id: 'stats', title: 'Stats' },
  { id: 'settings', title: 'Settings' },
]

interface Props {
  view: View
  onGo: (change: Partial<View>) => void
  children?: ReactNode // at the right end
}

export function SiteHeader({ view, onGo, children }: Props) {
  const { tab } = view
  return (
    <header className={cn('flex h-14 shrink-0 items-center gap-2 border-b bg-background sm:gap-3', PAGE_X)}>
      <div className="flex items-center gap-2 max-sm:hidden">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <BriefcaseBusinessIcon className="size-4" />
        </div>
        <span className="font-semibold">jobbot</span>
      </div>
      <nav aria-label="Pages" className="flex items-center gap-1">
        {TABS.map((t) => (
          <PageLink
            key={t.id}
            href={hashOf({ ...view, tab: t.id })}
            aria-current={tab === t.id ? 'page' : undefined}
            onGo={() => onGo({ tab: t.id })}
            className={cn(
              'rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-2.5',
              tab === t.id && 'bg-foreground/8 font-medium text-foreground hover:bg-foreground/8',
            )}
          >
            {t.title}
          </PageLink>
        ))}
      </nav>
      <div className="ml-auto">{children}</div>
    </header>
  )
}
