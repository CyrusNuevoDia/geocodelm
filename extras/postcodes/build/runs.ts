import { kilometres, type Entry, type Point } from "./codes.ts"

/** A stretch of consecutive codes that all get the same point, given in steps of the country's grid. */
export type Run = { count: number; row: number; column: number }
export type Grid = { step: number; across: number }

const KM = 111.2
/** Steps of `step` degrees north, and about the same distance east at the country's latitude. */
export function gridFor(entries: Entry[], km: number): Grid {
  const step = Math.max(1, Math.round((km / KM) * 1000)) / 1000
  const latitudes = entries.map((e) => Math.abs(e.middle[0])).sort((a, b) => a - b)
  return { step, across: Math.round((step / Math.cos((Math.min(75, latitudes[latitudes.length >> 1]) * Math.PI) / 180)) * 1000) / 1000 }
}
export const pointOf = ({ step, across }: Grid, row: number, column: number): Point => [row * step, column * across]

/**
 * The cheapest way to cover the codes: a run costs `start` bits, and a code whose point is more than `reach` km from its run's costs
 * `miss` bits. A nearer one costs up to `slope` of that, by the square of its distance. This is a Viterbi search, where the states are the grid's cells. A cell that costs a whole run more than the best one is
 * dropped, because starting it afresh later costs no more.
 */
export function cover(entries: Entry[], grid: Grid, reach: number, miss: number, start: number, slope = 0.2): Run[] {
  type State = { row: number; column: number; at: Point; cost: number; from: number }
  let states = new Map<number, State>()
  let before = 0
  const chosen: State[] = []
  const id = (row: number, column: number) => row * 100_000 + column
  for (let i = 0; i < entries.length; i++) {
    const { middle, points, codes } = entries[i]
    const weight = miss * Math.min(codes, 12)
    const cost = (at: Point) => {
      const d = kilometres(at, middle)
      return d > reach ? weight : (weight * slope * d * d) / (reach * reach)
    }
    const next = new Map<number, State>()
    let best = Infinity
    const put = (s: State) => { next.set(id(s.row, s.column), s); if (s.cost < best) best = s.cost }
    for (const s of states.values()) {
      const more = cost(s.at)
      put(s.cost > before + start ? { ...s, cost: before + start + more, from: i } : { ...s, cost: s.cost + more })
    }
    const rows = Math.ceil(reach / KM / grid.step)
    const [r, c] = [Math.round(middle[0] / grid.step), Math.round(middle[1] / grid.across)]
    for (let row = r - rows; row <= r + rows; row++) for (let column = c - rows; column <= c + rows; column++) {
      if (next.has(id(row, column))) continue
      const at = pointOf(grid, row, column)
      if (kilometres(at, middle) <= reach || (row === r && column === c)) put({ row, column, at, cost: before + start + cost(at), from: i })
    }
    let winner: State | undefined
    for (const [key, s] of next) {
      if (s.cost > best + start) next.delete(key)
      else if (s.cost === best) winner = s
    }
    chosen.push({ ...winner! })
    states = next
    before = best
  }
  const runs: Run[] = []
  for (let end = entries.length - 1; end >= 0; ) {
    const { row, column, from } = chosen[end]
    runs.push({ count: end - from + 1, row, column })
    end = from - 1
  }
  return runs.reverse()
}
