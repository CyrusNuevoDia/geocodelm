import type { Kernel, Pattern } from "./kernel.ts"

const LONGEST = 64
/** Codes above 31 (digits) share four slots in the kernel, whose tables hold 32 entries. */
const narrow = (code: number) => (code < 32 ? code : 28 + (code & 3))

/** A searchable list of spellings. Several places can share one spelling; they are chained through `next`. */
export class Names {
  private pool: Uint8Array
  private starts: Uint32Array
  private slots: Int32Array
  private first: Int32Array
  private next: Int32Array
  private best: Uint8Array
  private count = 0
  private used = 0
  private groups: { length: number; names: number; blocks: number; priors: number; out: number }[] = []
  private order = new Uint32Array()
  private out = 0

  constructor(nodes: number, letters: number) {
    this.pool = new Uint8Array(letters)
    this.starts = new Uint32Array(nodes + 1)
    this.slots = new Int32Array(1 << 20).fill(-1)
    this.first = new Int32Array(nodes)
    this.next = new Int32Array(nodes)
    this.best = new Uint8Array(nodes)
  }

  private slot(codes: ArrayLike<number>, length: number) {
    let hash = 0x811c9dc5
    for (let i = 0; i < length; i++) hash = Math.imul(hash ^ codes[i], 0x01000193)
    for (let s = (hash ^ (hash >>> 15)) & (this.slots.length - 1); ; s = (s + 1) & (this.slots.length - 1)) {
      const entry = this.slots[s]
      if (entry < 0) return s
      const start = this.starts[entry]
      if (this.starts[entry + 1] - start !== length) continue
      let i = 0
      while (i < length && this.pool[start + i] === codes[i]) i++
      if (i === length) return s
    }
  }

  /** `prior` is the byte cost of guessing this place before reading the query. */
  add(codes: ArrayLike<number>, length: number, node: number, prior: number) {
    length = Math.min(length, LONGEST)
    const s = this.slot(codes, length)
    let entry = this.slots[s]
    if (entry < 0) {
      entry = this.slots[s] = this.count++
      for (let i = 0; i < length; i++) this.pool[this.used++] = codes[i]
      this.starts[entry + 1] = this.used
      this.first[entry] = -1
      this.best[entry] = 255
    }
    this.next[node] = this.first[entry]
    this.first[entry] = node
    if (prior < this.best[entry]) this.best[entry] = prior
  }

  /** The entry spelled exactly like this, or -1. */
  find(codes: ArrayLike<number>, length: number) {
    return this.slots[this.slot(codes, length)]
  }

  *nodes(entry: number) {
    for (let node = this.first[entry]; node >= 0; node = this.next[node]) yield node
  }

  /** Bytes that `freeze` will take from the kernel. */
  get bytes() {
    return this.used + this.count * 2 + LONGEST * 16 * (LONGEST + 4)
  }

  /** Copies the spellings into the kernel, grouped by length and interleaved 16 at a time. */
  freeze({ heap, allocate }: Kernel) {
    const byLength = Array.from({ length: LONGEST + 1 }, () => [] as number[])
    for (let entry = 0; entry < this.count; entry++) byLength[this.starts[entry + 1] - this.starts[entry]].push(entry)
    const padded = byLength.map((entries) => Math.ceil(entries.length / 16) * 16)
    const total = padded.reduce((a, b) => a + b, 0)
    this.order = new Uint32Array(total)
    this.out = allocate(total)
    const priors = allocate(total)
    heap.fill(255, priors, priors + total)
    let filled = 0
    byLength.forEach((entries, length) => {
      if (!entries.length || !length) return
      const names = allocate(padded[length] * length)
      entries.forEach((entry, i) => {
        const block = names + (i >> 4) * 16 * length + (i & 15)
        for (let j = 0; j < length; j++) heap[block + 16 * j] = narrow(this.pool[this.starts[entry] + j])
        heap[priors + filled + i] = this.best[entry]
        this.order[filled + i] = entry
      })
      this.groups.push({ length, names, blocks: padded[length] / 16, priors: priors + filled, out: this.out + filled })
      filled += padded[length]
    })
  }

  /** The `limit` cheapest spellings of [shortest, longest] letters, as [entry, byte cost including the prior]. */
  search(kernel: Kernel, pattern: Pattern, shortest: number, longest: number, limit: number): [entry: number, cost: number][] {
    const groups = this.groups.filter((g) => g.length >= shortest && g.length <= longest)
    if (!groups.length) return []
    kernel.load(pattern)
    for (const { length, names, blocks, priors, out } of groups) kernel.scan(names, length, blocks, pattern, priors, out)
    const from = groups[0].out
    const last = groups[groups.length - 1]
    const found = kernel.lowest(from, last.out + last.blocks * 16 - from, limit)
    return Array.from(found, (i) => [this.order[from - this.out + i], kernel.heap[from + i]])
  }
}
