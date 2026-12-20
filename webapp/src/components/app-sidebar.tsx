import { BarChart3Icon, BriefcaseBusinessIcon, FileTextIcon, MailIcon, MoonIcon, SettingsIcon, SquareKanbanIcon, SunIcon } from 'lucide-react'
import { useTheme } from 'next-themes'
import type * as React from 'react'
import type { Overview } from '@/api/types'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'

export type Page = 'jobs' | 'board' | 'mail' | 'stats' | 'brief' | 'settings'

const PAGES: { id: Page; title: string; icon: React.ReactNode }[] = [
  { id: 'jobs', title: 'Applications', icon: <BriefcaseBusinessIcon /> },
  { id: 'board', title: 'Interviews', icon: <SquareKanbanIcon /> },
  { id: 'mail', title: 'Emails', icon: <MailIcon /> },
  { id: 'stats', title: 'Stats', icon: <BarChart3Icon /> },
  { id: 'brief', title: 'Brief', icon: <FileTextIcon /> },
  { id: 'settings', title: 'Settings', icon: <SettingsIcon /> },
]

interface Props extends React.ComponentProps<typeof Sidebar> {
  page: Page
  onPage: (page: Page) => void
  overview: Overview | null
  mailPending: number
}

export function AppSidebar({ page, onPage, overview, mailPending, ...props }: Props) {
  const { resolvedTheme, setTheme } = useTheme()
  const interviewing = overview?.by_status.interview ?? 0
  const waiting = overview
    ? (['drafted', 'ready', 'needs_manual', 'blocked'] as const).reduce((n, s) => n + (overview.by_status[s] ?? 0), 0)
    : 0
  const calls = overview ? Object.entries(overview.calls_today) : []

  return (
    <Sidebar collapsible="offcanvas" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" className="cursor-default hover:bg-transparent">
              <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <BriefcaseBusinessIcon className="size-4" />
              </div>
              <div className="grid leading-tight">
                <span className="font-semibold">jobbot</span>
                <span className="text-xs text-muted-foreground">local dashboard</span>
              </div>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {PAGES.map((item) => (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton isActive={page === item.id} tooltip={item.title} onClick={() => onPage(item.id)}>
                    {item.icon}
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                  {item.id === 'jobs' && waiting > 0 && <SidebarMenuBadge>{waiting}</SidebarMenuBadge>}
                  {item.id === 'board' && interviewing > 0 && <SidebarMenuBadge>{interviewing}</SidebarMenuBadge>}
                  {item.id === 'mail' && mailPending > 0 && <SidebarMenuBadge>{mailPending}</SidebarMenuBadge>}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        {overview && (
          <SidebarGroup className="mt-auto">
            <SidebarGroupLabel>Model calls today</SidebarGroupLabel>
            <SidebarGroupContent className="space-y-1.5 px-2 text-xs">
              {calls.length === 0 && <p className="text-muted-foreground">None yet</p>}
              {calls.map(([stage, n]) => {
                const cap = overview.caps[stage]
                const pct = cap ? Math.min(100, (100 * n) / cap) : 0
                return (
                  <div key={stage}>
                    <div className="flex justify-between text-muted-foreground">
                      <span>{stage}</span>
                      <span className="tabular-nums">
                        {n}/{cap ?? '–'}
                      </span>
                    </div>
                    <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className={pct >= 90 ? 'h-full bg-destructive' : 'h-full bg-primary/60'}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                )
              })}
              {overview.limit_hit && <p className="font-medium text-destructive">Subscription limit hit</p>}
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>
              {resolvedTheme === 'dark' ? <SunIcon /> : <MoonIcon />}
              <span>{resolvedTheme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  )
}
