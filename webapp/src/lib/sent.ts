import type { BoardCard, InterviewBoard, Lane } from '@/api/types'

export const ROUNDS: Lane[] = ['screening', 'assessment', 'interviews', 'final']

/** Lanes a card may move to: forward, or to another interview round. Rejected and offer are final;
 * a ghosted application can still get a reply or an interview. The server checks again. */
export function targets(card: BoardCard, lane: Lane, order: Lane[]): Lane[] {
  if (card.status === 'rejected' || card.status === 'offer') return []
  if (card.status === 'ghosted') return ['replied', ...ROUNDS]
  const at = order.indexOf(lane)
  return order.filter((l, i) => l !== lane && (i > at || (ROUNDS.includes(l) && ROUNDS.includes(lane))))
}

export type SentGroupId = 'interviews' | 'offer' | 'replied' | 'waiting' | 'closed'

export interface SentRow {
  card: BoardCard
  lane: Lane
}

export interface SentGroup {
  id: SentGroupId
  title: string
  rows: SentRow[]
}

const GROUPS: { id: SentGroupId; title: string; lanes: Lane[] }[] = [
  { id: 'interviews', title: 'In interviews', lanes: ROUNDS },
  { id: 'offer', title: 'Offer', lanes: ['offer'] },
  { id: 'replied', title: 'Replied', lanes: ['replied'] },
  { id: 'waiting', title: 'Waiting', lanes: ['applied'] },
  { id: 'closed', title: 'Closed', lanes: ['closed'] },
]

/** Sent applications by where they stand, in the order above; empty groups are left out.
 * Within a group, rows keep the board's order (lane, then longest waiting first). */
export function groupSent(board: InterviewBoard): SentGroup[] {
  const byLane = new Map(board.lanes.map((l) => [l.id, l.cards]))
  return GROUPS.map((g) => ({
    id: g.id,
    title: g.title,
    rows: g.lanes.flatMap((lane) => (byLane.get(lane) ?? []).map((card) => ({ card, lane }))),
  })).filter((g) => g.rows.length > 0)
}

/** Closed is folded away unless opened, or unless it is all there is. */
export function isFolded(group: SentGroup, groups: SentGroup[], closedOpen: boolean): boolean {
  return group.id === 'closed' && !closedOpen && groups.length > 1
}

/** The ids in the order the Sent table shows them, for stepping through with J/K. */
export function sentOrder(board: InterviewBoard | null, closedOpen: boolean): number[] {
  if (!board) return []
  const groups = groupSent(board)
  return groups.filter((g) => !isFolded(g, groups, closedOpen)).flatMap((g) => g.rows.map((r) => r.card.application_id))
}

export function ago(days: number | null): string {
  if (days === null) return '—'
  return days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`
}
