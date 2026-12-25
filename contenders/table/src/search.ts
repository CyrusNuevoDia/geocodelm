// Finds the stored spellings that most cheaply turn into a query under the channel's chunk costs, in bits.
export type Rule = [script: number, query: string, name: string, cost: number]
export type Match = { place: number; cost: number }

const UNIT = 4 // steps per bit
const SKIP = 11 * UNIT // passing over a letter no rule explains
const LONG = 32
const STRIDE = 3 * LONG
export const MAX_NAME = 40

const letterOf = (s: string, i: number) => (s[i] === " " ? 0 : s.charCodeAt(i) - 96)
/** Spellings of places of similar standing, laid out in WASM memory, with the least cost under each prior. */
export type Lexicon = { count: number; at: number[]; least: number[] }

/** Loads rules and spellings into WASM memory. `rules` cover each script on its own. */
export function channel(module: WebAssembly.Module, rules: Rule[], scripts: number) {
  const { exports } = new WebAssembly.Instance(module)
  const memory = exports.memory as WebAssembly.Memory
  const run = exports.search as (...args: number[]) => number
  const address = (name: string) => (exports[name] as WebAssembly.Global).value as number
  const [one, two, insert, rest, begin, places, totals, found, keepAt, limitAt, traceAt] = ["one", "two", "insert", "rest", "begin", "places", "totals", "found", "keep", "limit", "trace"].map(address)
  let free = address("__heap_base")
  let traces = 0
  let bytes = new Uint8Array(memory.buffer)
  const allocate = (size: number) => {
    const at = (free + 15) & ~15
    free = at + size
    if (free > bytes.length) {
      memory.grow(Math.ceil((free - bytes.length) / 65536))
      bytes = new Uint8Array(memory.buffer)
    }
    return at
  }

  const byQuery = Array.from({ length: scripts }, () => new Map<string, [number, number][]>())
  for (const [script, query, name, cost] of rules) {
    const table = name.length === 0 ? insert : name.length === 1 ? one + STRIDE * letterOf(name, 0) : two + STRIDE * (27 * letterOf(name, 0) + letterOf(name, 1))
    const entry: [number, number] = [table, Math.min(255, Math.round(cost * UNIT))]
    const same = byQuery[script].get(query)
    if (same) same.push(entry)
    else byQuery[script].set(query, [entry])
  }

  return {
    /** `forms[k]` spells place `owners[k]`; each of `priors` gives what spelling `k` costs before any letter, in bits. */
    lexicon(forms: string[], owners: number[], priors: ((k: number) => number)[]): Lexicon {
      const count = forms.length
      // Sorting on the first seven letters is enough for neighbours to share prefixes.
      const keys = Float64Array.from(forms, (form, k) => {
        let key = 0
        for (let i = 0; i < 7; i++) key = key * 32 + (i < form.length ? 1 + letterOf(form, i) : 0)
        return key * 2 ** 18 + k
      }).sort()
      const size = forms.reduce((sum, f) => sum + Math.min(f.length, MAX_NAME), 0)
      const at = [allocate(size), allocate(4 * count + 4), allocate(count), allocate(4 * count), ...priors.map(() => allocate(count))]
      const starts = new Uint32Array(memory.buffer, at[1], count + 1)
      const owner = new Uint32Array(memory.buffer, at[3], count)
      const least = priors.map(() => 255)
      let previous = ""
      for (let k = 0, i = at[0]; k < count; k++) {
        const from = keys[k] % 2 ** 18
        const form = forms[from].slice(0, MAX_NAME)
        let same = 0
        while (same < form.length && form[same] === previous[same]) same++
        bytes[at[2] + k] = same
        for (let j = 0; j < form.length; j++) bytes[i++] = letterOf(form, j)
        starts[k + 1] = i - at[0]
        owner[k] = owners[from]
        priors.forEach((prior, p) => {
          const cost = Math.min(255, Math.round(prior(from) * UNIT))
          bytes[at[4 + p] + k] = cost
          least[p] = Math.min(least[p], cost)
        })
        previous = form
      }
      return { count, at, least }
    },

    /** Readies the tables for a query, every total raised by `extra` bits. Then `search` can look through any lexicon. */
    prepare(query: string, script: number, extra = 0) {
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
      const words = new Uint32Array(memory.buffer)
      words[found >> 2] = 0
      words[keepAt >> 2] = keep
      words[limitAt >> 2] = Math.max(0, Math.min(255, limit * UNIT))
    },

    /** Matches the prepared query of length `n` against some spellings. */
    search({ count, at, least }: Lexicon, prior: number, n: number) {
      run(at[0], at[1], at[2], at[4 + prior], at[3], count, n, least[prior])
    },

    /** The bare cost of each spelling, in the lexicon's own order, for choosing what to store. */
    trace(lex: Lexicon, n: number): number[] {
      const words = new Uint32Array(memory.buffer)
      traces ||= allocate(1 << 16)
      words[traceAt >> 2] = traces
      words[limitAt >> 2] = 255
      run(lex.at[0], lex.at[1], lex.at[2], lex.at[4], lex.at[3], lex.count, n, 0)
      words[traceAt >> 2] = 0
      return Array.from(bytes.subarray(traces, traces + lex.count), (c) => (c === 255 ? Infinity : c / UNIT))
    },

    /** What was found since `begin`, cheapest first. */
    matches(): Match[] {
      const words = new Uint32Array(memory.buffer)
      return Array.from({ length: words[found >> 2] }, (_, i) => ({ place: words[(places >> 2) + i], cost: words[(totals >> 2) + i] / UNIT }))
    },
  }
}
