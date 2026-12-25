// The series colour of every stats chart: the default sequential blue, a step lighter on the dark surface.
export const BAR = 'bg-[#257de0] dark:bg-[#338ced]'
// The second series, where a chart has two.
export const BAR_2 = 'bg-[#eb6834] dark:bg-[#d95926]'
export const BAR_FILL = 'fill-[#257de0] dark:fill-[#338ced]'

/** A rate over fewer applications than this is not shown: it would say more about luck than about you. */
export const SMALL = 5

export function rate(n: number, of: number): string {
  return of < SMALL ? '–' : `${Math.round((100 * n) / of)}%`
}
