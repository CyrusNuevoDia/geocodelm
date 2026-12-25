import { inPieces, type Kernel } from "./kernel.ts"

// Finds the stored spellings that most cheaply turn into a query under the channel's chunk costs, in bits.
export type Rule = [script: number, query: string, name: string, cost: number]
export type Match = { place: number; cost: number }

export const UNIT = 4 // steps per bit
const SKIP = 11 * UNIT // passing over a letter no rule explains
const LONG = 32
const STRIDE = 3 * LONG
export const MAX_NAME = 40

const letterOf = (s: string, i: number) => (s[i] === " " ? 0 : s.charCodeAt(i) - 96)
/** Spellings of places of similar standing, laid out in WASM memory, with the least of their priors. */
export type Lexicon = { count: number; at: number[]; least: number }

/** Where the kernel holds spellings in letter codes, where each starts, and whose they are. */
export type Stored = { codes: number; starts: number; places: number }

/** Loads rules and spellings into WASM memory. `rules` cover each script on its own. */
export function channel(kernel: Kernel, rules: Rule[], scripts: number) {
  const { address } = kernel
  const allocate = (size: number) => kernel.allocate(size)
  const [one, two, insert, rest, begin, places, totals, found, keepAt, limitAt] = ["one", "two", "insert", "rest", "begin", "places", "totals", "found", "keep", "limit"].map(address)

  const byQuery = Array.from({ length: scripts }, () => new Map<string, [number, number][]>())
  for (const [script, query, name, cost] of rules) {
    const table = name.length === 0 ? insert : name.length === 1 ? one + STRIDE * letterOf(name, 0) : two + STRIDE * (27 * letterOf(name, 0) + letterOf(name, 1))
    const entry: [number, number] = [table, Math.min(255, Math.round(cost * UNIT))]
    const same = byQuery[script].get(query)
    if (same) same.push(entry)
    else byQuery[script].set(query, [entry])
  }

  return {
    /** Lays out some of the spellings in a pool. `costs` holds the bits, in steps, that each place costs before any letter. */
    lexicon({ codes, starts, places }: Stored, ids: Uint32Array, costs: Uint8Array): Lexicon {
      const count = ids.length
      const order = kernel.store(ids)
      let size = 0
      const from = kernel.words.subarray(starts >> 2)
      for (const id of ids) size += from[id + 1] - from[id]
      const [letters, ends, shared, owners, prior] = [size, 4 * count + 4, count, 4 * count, count].map(allocate)
      const placeCosts = kernel.store(costs)
      const scratch = allocate(16 * count + 16)
      const { run } = kernel
      const each = (visit: (from: number, to: number) => void) => inPieces(count, 1 << 12, visit)
      let [keys, sorted] = [scratch, scratch + 8 * count]
      each((from, to) => run.keys(codes, starts, order, keys, from, to))
      for (let pass = 0; pass < 4; pass++) {
        run.clear()
        each((from, to) => run.count(keys, pass, from, to))
        run.sum()
        each((from, to) => run.scatter(keys, sorted, pass, from, to))
        ;[keys, sorted] = [sorted, keys]
      }
      each((from, to) => run.lay(codes, starts, places, placeCosts, keys, MAX_NAME, letters, ends, shared, prior, owners, from, to))
      let least = 255
      for (let k = 0; k < count; k++) least = Math.min(least, kernel.bytes[prior + k])
      kernel.release(scratch, 16 * count)
      return { count, at: [letters, ends, shared, prior, owners], least }
    },

    /** Readies the tables for a query, every total raised by `extra` bits. Then `search` can look through any lexicon. */
    prepare(query: string, script: number, extra = 0) {
      const { bytes } = kernel
      const q = query.slice(0, LONG - 2)
      const n = q.length
      bytes.fill(255, one, one + 27 * STRIDE)
      bytes.fill(255, two, two + 27 * 27 * STRIDE)
      bytes.fill(255, insert, insert + STRIDE)
      for (let l = 0; l < 27; l++) bytes.fill(SKIP, one + STRIDE * l, one + STRIDE * l + LONG)
      for (const [table, cost] of byQuery[script].get("") ?? []) bytes.fill(cost, table, table + LONG)
      const tail = new Array(n + 1).fill(0)
      const start = [Math.round(extra * UNIT), ...new Array(n).fill(255)]
      for (let i = 1; i <= n; i++) bytes[insert + LONG + i] = SKIP
      for (let i = n - 1; i >= 0; i--) {
        tail[i] = SKIP + tail[i + 1]
        for (let a = 1; a <= 2 && i + a <= n; a++)
          for (const [table, cost] of byQuery[script].get(q.slice(i, i + a)) ?? []) {
            const cell = table + LONG * a + i + a
            if (cost < bytes[cell]) bytes[cell] = cost
            tail[i] = Math.min(tail[i], cost + tail[i + a])
          }
      }
      for (let i = 1; i <= n; i++) {
        start[i] = Math.min(255, start[i - 1] + bytes[insert + LONG + i])
        if (i > 1) start[i] = Math.min(start[i], start[i - 2] + bytes[insert + 2 * LONG + i])
      }
      bytes.fill(255, rest, rest + LONG)
      bytes.fill(255, begin, begin + LONG)
      for (let i = 0; i <= n; i++) {
        bytes[rest + i] = Math.min(255, tail[i])
        bytes[begin + i] = start[i]
      }
      return n
    },

    /** Forgets earlier matches; from here on, keeps the `keep` (at most 8) cheapest places below `limit` bits. */
    begin(keep: number, limit: number) {
      const { words } = kernel
      words[found >> 2] = 0
      words[keepAt >> 2] = keep
      words[limitAt >> 2] = Math.max(0, Math.min(255, limit * UNIT))
    },

    /** Matches the prepared query of length `n` against some spellings. */
    search({ count, at, least }: Lexicon, n: number) {
      kernel.run.search(at[0], at[1], at[2], at[3], at[4], count, n, least)
    },

    /** What was found since `begin`, cheapest first. */
    matches(): Match[] {
      const { words } = kernel
      return Array.from({ length: words[found >> 2] }, (_, i) => ({ place: words[(places >> 2) + i], cost: words[(totals >> 2) + i] / UNIT }))
    },
  }
}
