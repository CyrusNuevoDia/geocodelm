import { inPieces, type Kernel } from "./kernel.ts"
import { spell } from "./text.ts"

const LONGEST = 64
const MAX_QUERY = 48
const FOUND = 512
/** Costs travel as bytes, in eighths of a nat. */
export const toByte = (nats: number) => Math.min(255, Math.max(0, Math.round(nats * 8)))
/** Digits share four slots in the kernel, whose tables hold 32 entries. */
const narrow = (code: number) => (code < 32 ? code : 28 + (code & 3))

const LETTERS = "\0abcdefghijklmnopqrstuvwxyz 0123"
const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"]
const adjacent = (a: string, b: string) => ROWS.some((row) => row.includes(a) && row.includes(b) && Math.abs(row.indexOf(a) - row.indexOf(b)) === 1)
/** Pairs that transliterations and languages swap freely, so they cost less than an unrelated letter. */
const ALIKE = ["ae", "ei", "iy", "ou", "uw", "vw", "bv", "bp", "dt", "gk", "ck", "kq", "cs", "sz", "jy", "gj", "fv", "ij", "ao", "eo", "eu", "ai", "iu", "lr", "mn", "hx", "kx", "jz", "xs", "cq", "au", "fp"]
export type Slips = { slip: number; neighbour: number; alike: number; other: number }

/** Spellings in letter codes, one after another: `starts` has one more entry than there are spellings. */
export type Pool = { codes: Uint8Array; starts: Uint32Array; places: Uint32Array; tolls: Uint8Array; count: number }
/** Lists go into the kernel in pieces, because its memory never shrinks again. */
const PIECE = 1 << 16
const NAMES = PIECE / LONGEST

/** Every spelling that places answer to, grouped by length and interleaved 16 at a time. Each has a position, and one place. */
export class Forms {
  private kernel: Kernel
  private placePriors: Uint8Array
  private owners: number
  private priors: number
  private scores: number
  private input: { query: number; subs: number; ins: number; dels: number; found: number }
  private groups: { length: number; lanes: number; blocks: number; first: number }[] = []

  /** `placePriors` are the byte costs of guessing each place before reading the query. `aliases` has a line per place, each ending in a newline. */
  constructor(kernel: Kernel, names: Pool, aliases: Uint8Array, placePriors: Uint8Array, aliasToll: number) {
    this.kernel = kernel
    this.placePriors = placePriors
    const room = kernel.allocate(PIECE + 9 * NAMES + 4)
    const readAliases = (use: (from: number, to: number) => void) => {
      kernel.run.rewind()
      inPieces(aliases.length, PIECE, (from, to) => {
        kernel.bytes.set(aliases.subarray(from, to), room)
        use(room, room + to - from)
      })
    }
    const counts = kernel.store(new Uint32Array(LONGEST + 1))
    readAliases((from, to) => kernel.run.tally(from, to, counts))
    const perLength = kernel.words.slice(counts >> 2, (counts >> 2) + LONGEST + 1)
    for (let k = 0; k < names.count; k++) perLength[Math.min(LONGEST, names.starts[k + 1] - names.starts[k])]++
    let total = 0
    for (let length = 1; length <= LONGEST; length++) {
      if (!perLength[length]) continue
      const blocks = Math.ceil(perLength[length] / 16)
      this.groups.push({ length, lanes: kernel.allocate(16 * blocks * length), blocks, first: total })
      total += 16 * blocks
    }
    this.owners = kernel.allocate(4 * total)
    this.priors = kernel.allocate(total)
    this.scores = kernel.allocate(total)
    this.input = { query: kernel.allocate(MAX_QUERY + 16), subs: kernel.allocate(MAX_QUERY * 32), ins: kernel.allocate(MAX_QUERY), dels: kernel.allocate(32), found: kernel.allocate(FOUND * 4) }
    const byPlace = kernel.store(placePriors)
    kernel.bytes.fill(255, this.priors, this.priors + total)
    const [lanes, firsts, filled] = ["lanes", "firsts", "filled"].map((name) => kernel.address(name) >> 2)
    kernel.words.fill(0, filled, filled + LONGEST + 1)
    for (const { length, lanes: at, first } of this.groups) {
      kernel.words[lanes + length] = at
      kernel.words[firsts + length] = first
    }
    const [starts, places, tolls] = [room + PIECE, room + PIECE + 4 * NAMES + 4, room + PIECE + 8 * NAMES + 4]
    inPieces(names.count, NAMES, (from, to) => {
      const { bytes, words } = kernel
      bytes.set(names.codes.subarray(names.starts[from], names.starts[to]), room)
      words.set(names.starts.subarray(from, to + 1), starts >> 2)
      words.set(names.places.subarray(from, to), places >> 2)
      bytes.set(names.tolls.subarray(from, to), tolls)
      kernel.run.fillPool(room - names.starts[from], starts, places, tolls, 0, to - from, byPlace, this.owners, this.priors)
    })
    readAliases((from, to) => kernel.run.fillText(from, to, byPlace, aliasToll, this.owners, this.priors))
    kernel.release(room, PIECE)
  }

  owner(position: number) {
    return this.kernel.words[(this.owners >> 2) + position] & 0x7fffffff
  }

  /** Whether this spelling was romanised from another script. */
  isForeign(position: number) {
    return this.kernel.words[(this.owners >> 2) + position] > 0x7fffffff
  }

  /** What it costs to use this spelling for its place, in nats. */
  toll(position: number) {
    return (this.kernel.bytes[this.priors + position] - this.placePriors[this.owner(position)]) / 8
  }

  /** Positions of everything spelled exactly like this. */
  find(text: string): number[] {
    const { kernel, input } = this
    const length = spell(text, kernel.bytes.subarray(input.query, input.query + LONGEST))
    const group = this.groups.find((g) => g.length === length)
    if (!group) return []
    const n = kernel.run.exact(input.query, length, group.lanes, group.blocks, group.first, input.found, FOUND)
    return Array.from(kernel.words.subarray(input.found >> 2, (input.found >> 2) + n))
  }

  /** The `limit` spellings that differ least from the text by slips, with what the slips cost. Slips and prior may cost `most` nats in all. */
  search(text: string, { slip, neighbour, alike, other }: Slips, limit: number, most: number): [position: number, nats: number][] {
    const codes = new Uint8Array(MAX_QUERY)
    const m = spell(text.slice(0, MAX_QUERY), codes)
    const reach = m < 6 ? 2 : 3
    const groups = this.groups.filter((g) => g.length >= m - reach && g.length <= m + reach)
    if (!m || !groups.length || most < 0) return []
    const { kernel, input } = this
    const { bytes } = kernel
    for (let i = 0; i < m; i++) {
      const code = narrow(codes[i])
      const letter = LETTERS[code]
      bytes[input.query + i] = code
      for (let c = 0; c < 32; c++) {
        const cost = c === code ? 0 : adjacent(letter, LETTERS[c]) ? neighbour : ALIKE.some((pair) => pair.includes(letter) && pair.includes(LETTERS[c])) ? alike : other
        bytes[input.subs + 32 * i + c] = toByte(cost)
      }
      bytes[input.ins + i] = toByte(codes[i] === codes[i - 1] || codes[i] === codes[i + 1] || code === 27 ? slip : (slip + other) / 2)
    }
    bytes.fill(toByte(slip), input.dels, input.dels + 32)
    const { first } = groups[0]
    for (const { length, lanes, blocks, first } of groups)
      kernel.run.scan(lanes, length, blocks, input.query, input.subs, input.ins, m, input.dels, toByte(slip), this.priors + first, this.scores + first, Math.min(250, toByte(most)))
    const last = groups[groups.length - 1]
    const n = kernel.run.lowest(this.scores + first, last.first + last.blocks * 16 - first, Math.min(limit, FOUND), input.found)
    return Array.from(kernel.words.subarray(input.found >> 2, (input.found >> 2) + n), (i) => [first + i, (bytes[this.scores + first + i] - bytes[this.priors + first + i]) / 8])
  }
}
