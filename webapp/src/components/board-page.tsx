import { ArrowRightIcon, StickyNoteIcon } from 'lucide-react'
import type { BoardCard, InterviewBoard, Lane } from '@/api/types'
import { StatusBadge } from '@/components/badges'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

const ROUNDS: Lane[] = ['screening', 'assessment', 'interviews', 'final']

/** Lanes a card may move to: forward, or to another interview round. Rejected and offer are final;
 * a ghosted application can still get a reply or an interview. The server checks again. */
function targets(card: BoardCard, lane: Lane, order: Lane[]): Lane[] {
  if (card.status === 'rejected' || card.status === 'offer') return []
  if (card.status === 'ghosted') return ['replied', ...ROUNDS]
  const at = order.indexOf(lane)
  return order.filter((l, i) => l !== lane && (i > at || (ROUNDS.includes(l) && ROUNDS.includes(lane))))
}

function waited(days: number | null) {
  if (days === null) return null
  return days === 0 ? 'sent today' : days === 1 ? 'sent 1 day ago' : `sent ${days} days ago`
}

interface Props {
  board: InterviewBoard | null
  openId: number | null
  onOpen: (id: number) => void
  onMove: (id: number, lane: Lane) => void
}

export function BoardPage({ board, openId, onOpen, onMove }: Props) {
  if (!board) return <Skeleton className="h-96 w-full" />
  const order = board.lanes.map((l) => l.id)
  const titles = Object.fromEntries(board.lanes.map((l) => [l.id, l.title])) as Record<Lane, string>
  if (board.lanes.every((l) => l.cards.length === 0)) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        Nothing sent yet. Applications show up here once they are submitted, and you move them along as they progress.
      </div>
    )
  }
  return (
    // The lanes scroll sideways on narrow screens; each lane scrolls with the page.
    <div className="-mx-4 overflow-x-auto px-4 pb-2 lg:-mx-6 lg:px-6">
      <div className="flex min-w-max gap-3">
        {board.lanes.map((lane) => (
          <section key={lane.id} aria-label={lane.title} className="flex w-56 shrink-0 flex-col gap-2 rounded-xl bg-muted/50 p-2">
            <h3 className="flex items-center justify-between px-1.5 pt-1 text-sm font-medium">
              {lane.title}
              <span className="text-xs text-muted-foreground tabular-nums">{lane.cards.length}</span>
            </h3>
            {lane.cards.map((card) => {
              const moves = targets(card, lane.id, order)
              return (
                <div
                  key={card.application_id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpen(card.application_id)}
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault()
                      onOpen(card.application_id)
                    }
                  }}
                  className={cn(
                    'cursor-pointer space-y-1.5 rounded-lg border bg-card p-3 text-left shadow-xs transition-colors hover:border-foreground/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    openId === card.application_id && 'border-primary/50 ring-1 ring-primary/30',
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{card.company}</p>
                      <p className="line-clamp-2 text-xs text-muted-foreground">{card.title}</p>
                    </div>
                    {moves.length > 0 && (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Move ${card.company}`} className="-mt-1 -mr-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                            <ArrowRightIcon />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
                          <DropdownMenuLabel className="text-xs text-muted-foreground">Move to</DropdownMenuLabel>
                          {moves.map((to) => (
                            <DropdownMenuItem key={to} onSelect={() => onMove(card.application_id, to)}>
                              {titles[to]}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {lane.id === 'closed' && <StatusBadge status={card.status} />}
                    <span>{waited(card.days)}</span>
                  </div>
                  {card.last_note && (
                    <p className="flex gap-1.5 text-xs text-muted-foreground">
                      <StickyNoteIcon className="mt-0.5 size-3 shrink-0" />
                      <span className="line-clamp-2">{card.last_note}</span>
                    </p>
                  )}
                </div>
              )
            })}
          </section>
        ))}
      </div>
    </div>
  )
}
