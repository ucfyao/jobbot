import { ChevronDownIcon, ChevronRightIcon, StickyNoteIcon } from 'lucide-react'
import type { InterviewBoard } from '@/api/types'
import { StatusBadge } from '@/components/badges'
import { Flash, LiveText, UnseenDot } from '@/components/run/live-mark'
import { Skeleton } from '@/components/ui/skeleton'
import { useOpenRowInView } from '@/hooks/useOpenRowInView'
import type { LiveRow } from '@/lib/live'
import { ago, groupSent, isFolded, ROUNDS } from '@/lib/sent'
import { cn } from '@/lib/utils'

interface Props {
  board: InterviewBoard | null
  openId: number | null
  onOpen: (id: number) => void
  closedOpen: boolean
  onClosedOpen: (open: boolean) => void
  live: Map<number, LiveRow> // what the current or last run did, by application
  unseen: Set<number> // changed by it and not opened since
}

/** Sent applications grouped by where they stand. The stage is changed in the open application. */
export function SentList({ board, openId, onOpen, closedOpen, onClosedOpen, live, unseen }: Props) {
  const listRef = useOpenRowInView(openId)
  if (!board) return <Skeleton className="m-3 h-64" />
  const groups = groupSent(board)
  if (groups.length === 0) {
    return (
      <div className="p-10 text-center text-sm text-muted-foreground">
        Nothing sent yet. Applications show up here once they are submitted, and you move them along as they progress.
      </div>
    )
  }
  const titles = new Map(board.lanes.map((l) => [l.id, l.title]))

  return (
    <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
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
                className="flex w-full cursor-pointer items-center gap-1.5 bg-muted/50 px-3 py-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
              >
                {collapsed ? <ChevronRightIcon className="size-3.5" /> : <ChevronDownIcon className="size-3.5" />}
                {heading}
              </button>
            ) : (
              <h3 className="flex items-center gap-1.5 bg-muted/50 px-3 py-1.5 text-xs font-medium text-muted-foreground">{heading}</h3>
            )}
            {!collapsed && (
              <ul className="divide-y border-t">
                {group.rows.map(({ card, lane }) => {
                  const id = card.application_id
                  const row = live.get(id)
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        aria-current={openId === id}
                        onClick={() => onOpen(id)}
                        className={cn(
                          'relative block w-full cursor-pointer px-3 py-2.5 text-left text-sm hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none',
                          openId === id && 'bg-muted shadow-[inset_2px_0_0_var(--primary)] hover:bg-muted',
                        )}
                      >
                        {row && <Flash row={row} />}
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium">{card.company}</span>
                          {unseen.has(id) && !row?.running && <UnseenDot />}
                          {row?.running ? <LiveText row={row} /> : <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">{ago(card.days)}</span>}
                        </div>
                        <div className="flex items-start gap-2 text-muted-foreground">
                          <span className="line-clamp-2 min-w-0 flex-1">{card.title}</span>
                          {/* The other groups are a single stage: their heading says it. */}
                          {ROUNDS.includes(lane) && <span className="shrink-0 text-xs">{titles.get(lane)}</span>}
                          {lane === 'closed' && <StatusBadge status={card.status} />}
                        </div>
                        {card.last_note && (
                          <div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                            <StickyNoteIcon className="size-3 shrink-0" />
                            <span className="truncate">{card.last_note}</span>
                          </div>
                        )}
                      </button>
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
