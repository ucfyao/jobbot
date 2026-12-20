import { ChevronDownIcon, ChevronRightIcon, StickyNoteIcon } from 'lucide-react'
import type { InterviewBoard, Lane } from '@/api/types'
import { StatusBadge } from '@/components/badges'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ago, groupSent, isFolded, targets } from '@/lib/sent'
import { cn } from '@/lib/utils'

interface Props {
  board: InterviewBoard | null
  openId: number | null
  onOpen: (id: number) => void
  onMove: (id: number, lane: Lane) => void
  closedOpen: boolean
  onClosedOpen: (open: boolean) => void
  touched: Set<number> // applications the current or last run worked on
}

const COLUMNS = '@2xl/sent:grid-cols-[minmax(0,1fr)_12rem_7rem_minmax(0,1fr)]'

/** Sent applications grouped by where they stand. A row opens the application; its stage moves it. */
export function SentTable({ board, openId, onOpen, onMove, closedOpen, onClosedOpen, touched }: Props) {
  if (!board) return <Skeleton className="h-64 w-full" />
  const groups = groupSent(board)
  if (groups.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        Nothing sent yet. Applications show up here once they are submitted, and you move them along as they progress.
      </div>
    )
  }
  const order = board.lanes.map((l) => l.id)
  const titles = Object.fromEntries(board.lanes.map((l) => [l.id, l.title])) as Record<Lane, string>

  return (
    <div className="@container/sent overflow-hidden rounded-lg border">
      <div className={cn('hidden gap-4 border-b bg-muted/50 px-4 py-2 text-sm font-medium text-muted-foreground @2xl/sent:grid', COLUMNS)}>
        <span>Company and role</span>
        <span>Stage</span>
        <span>Sent</span>
        <span>Last note</span>
      </div>
      {groups.map((group) => {
        const collapsed = isFolded(group, groups, closedOpen)
        const heading = (
          <>
            {group.title}
            <span className="tabular-nums">{group.rows.length}</span>
          </>
        )
        return (
          <section key={group.id} aria-label={group.title} className="border-b last:border-b-0">
            {group.id === 'closed' && groups.length > 1 ? (
              <button
                type="button"
                aria-expanded={!collapsed}
                onClick={() => onClosedOpen(!closedOpen)}
                className="flex w-full cursor-pointer items-center gap-1.5 bg-muted/30 px-4 py-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                {collapsed ? <ChevronRightIcon className="size-3.5" /> : <ChevronDownIcon className="size-3.5" />}
                {heading}
              </button>
            ) : (
              <h3 className="flex items-center gap-1.5 bg-muted/30 px-4 py-1.5 text-xs font-medium text-muted-foreground">{heading}</h3>
            )}
            {!collapsed && (
              <ul className="divide-y border-t">
                {group.rows.map(({ card, lane }) => {
                  const id = card.application_id
                  const moves = targets(card, lane, order)
                  return (
                    <li
                      key={id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onOpen(id)}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          onOpen(id)
                        }
                      }}
                      className={cn(
                        'grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2.5 hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none',
                        COLUMNS,
                        touched.has(id) && openId !== id && 'bg-emerald-500/5',
                        openId === id && 'bg-muted hover:bg-muted',
                      )}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{card.company}</div>
                        <div className="truncate text-sm text-muted-foreground">{card.title}</div>
                      </div>
                      {/* The dropdown is its own control: using it does not open the row. */}
                      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                        {moves.length === 0 ? (
                          <span className="text-sm">{titles[lane]}</span>
                        ) : (
                          <Select value={lane} onValueChange={(to) => to !== lane && onMove(id, to as Lane)}>
                            <SelectTrigger size="sm" className="w-36" aria-label={`Stage of ${card.company}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {[lane, ...moves].map((l) => (
                                <SelectItem key={l} value={l}>
                                  {titles[l]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                        {lane === 'closed' && <StatusBadge status={card.status} />}
                      </div>
                      <span className="text-sm text-muted-foreground tabular-nums">{ago(card.days)}</span>
                      <span className="hidden min-w-0 gap-1.5 text-sm text-muted-foreground @2xl/sent:flex">
                        {card.last_note && (
                          <>
                            <StickyNoteIcon className="mt-0.5 size-3.5 shrink-0" />
                            <span className="truncate">{card.last_note}</span>
                          </>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
