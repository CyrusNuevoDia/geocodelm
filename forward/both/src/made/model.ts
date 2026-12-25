// Made by adapt.ts from ../encoder/src/model.ts. Don't edit.
import type { Atlas } from "../../../encoder/src/atlas.ts"
import { CLASSES, TABLES } from "../../../encoder/src/chance.ts"
import { normaliseName, normaliseQuery, regionText } from "../../../encoder/src/text.ts"

export const QUERY_MAX = 64
const NAME_MAX = 32
const READ_MAX = 20
const PAGE = 65536
/** What 1.0 becomes in a one-byte search vector. */
const UNIT = 400
const SHORTLIST = 256
const WIDE = 160
/** As in train/model.py: a search score this far behind the best says no more than that. */
const BEHIND = 20

/** Tensors with a shape are matrices that apply() in engine.c multiplies by as whole numbers. */
type Tensor = [length: number, step: number, inputs?: number, outputs?: number]
type Header = {
  d: number; wide: number; heads: number; blocks: string; char: number; trigram: number; D: number
  pair: number; pair_wide: number; pair_heads: number; pair_blocks: number
  scale: number; vocabulary: string; sections: [string, Tensor[]][]
}
type Nibbles = {
  pack(from: number, count: number, D: number, average: number, to: number): void
  search(e: number, world: number, vectors: number, count: number, D: number, scale: number, unit: number, k: number, best: number, scores: number): void
}
type Engine = {
  memory: WebAssembly.Memory
  __heap_base: WebAssembly.Global
  query(tokens: number, n: number, d: number, wide: number, heads: number, blocks: number, c: number, D: number, letters: number, w: number, h: number, e: number): number
  unpack(from: number, n: number, step: number, inputs: number, outputs: number, to: number): void
  tally(letters: number, starts: number, classes: number, from: number, to: number, counts: number): void
  trigrams(spelled: number, from: number, to: number, used: number, kinds: number, c: number, hidden: number, D: number, letters: number, w: number, shares: number, step: number, out: number): number
  regions(ids: number, starts: number, count: number, D: number, trigram: number, w: number, out: number): void
  narrows(world: number, nations: number, regions: number, D: number, narrow: number): void
  places(world: number, nations: number, from: number, to: number, D: number, unit: number, narrow: number, out: number): void
  search(e: number, world: number, vectors: number, count: number, D: number, scale: number, unit: number, k: number, best: number, scores: number): void
  rescore(e: number, world: number, D: number, scale: number, k: number, best: number, scores: number): void
  read(tokens: number, h: number, n: number, qd: number, D: number, d: number, wide: number, heads: number, blocks: number, world: number, spelled: number, best: number, scores: number, k: number, nations: number, w: number, room: number): void
}

/** Splits a job into calls, because engines only swap in fast code between them. */
const inPieces = (count: number, size: number, work: (from: number, to: number) => void) => {
  for (let from = 0; from < count; from += size) work(from, Math.min(count, from + size))
}
const align = (n: number) => (n + 15) & ~15

/** The encoder and reader, with every place encoded and ready to search. */
export function openModel(weights: ArrayBuffer, wasm: ArrayBuffer | WebAssembly.Module, small: WebAssembly.Module, atlas: Atlas) {
  const bytes = new Uint8Array(weights)
  const start = bytes.indexOf(10) + 1
  const header: Header = JSON.parse(new TextDecoder().decode(bytes.subarray(0, start)))
  const { D, char, d, pair } = header
  const letters = [...header.vocabulary]
  const token = new Map(letters.map((letter, i) => [letter, i + 2]))
  const { count, regions, regionOf, names, ends } = atlas
  const nations = [...new Set(regions.map((r) => r.country))]

  // Names become trigram ids. Only a few hundred characters occur, so each is normalised once.
  const spelling = new Map<number, number[]>()
  const single = new Uint16Array(1 << 16)
  const spell = (code: number) => {
    const letter = String.fromCodePoint(code)
    const known = [...normaliseName(`a${letter}a`).slice(1, -1)].map((l) => token.get(l) ?? 1)
    spelling.set(code, known)
    if (known.length === 1 && code < 0xd800) single[code] = known[0]
    return known
  }
  const ids = new Uint16Array(names.length + count)
  const starts = new Uint32Array(count + 1)
  const slots = new Uint16Array(1 << 17)
  const keys = new Float64Array(1 << 16)
  const vocabulary = letters.length + 2
  let distinct = 1
  const trigramOf = (a: number, b: number, c: number) => {
    const key = (a * vocabulary + b) * vocabulary + c
    let s = Math.imul((a << 20) ^ (b << 10) ^ c, 0x9e3779b1) >>> 15
    while (slots[s] && keys[slots[s]] !== key) s = (s + 1) & (slots.length - 1)
    if (!slots[s]) keys[(slots[s] = distinct++)] = key
    return slots[s]
  }
  const buffer = new Uint16Array(NAME_MAX + 1)
  /** Adds one name's trigrams at `at` and returns where they end. */
  const add = (length: number, into: Uint16Array, at: number) => {
    if (buffer[length - 1] === 2 && length) length--
    buffer[length] = 0
    for (let j = 0; j < length; j++) into[at + j] = trigramOf(j ? buffer[j - 1] : 0, buffer[j], buffer[j + 1])
    return at + length
  }
  const load = (text: string, from: number, to: number) => {
    let n = 0
    for (let i = from; i < to && n < NAME_MAX; i++) {
      const quick = single[text.charCodeAt(i)]
      if (quick > 2) {
        buffer[n++] = quick
        continue
      }
      const code = text.codePointAt(i)!
      if (code > 0xffff) i++
      for (const t of spelling.get(code) ?? spell(code)) if (n < NAME_MAX && (t !== 2 || (n && buffer[n - 1] !== 2))) buffer[n++] = t
    }
    return n
  }
  /** Every name as query tokens, end to end. */
  const spelledOut = new Uint16Array(names.length + count)
  let used = 0
  for (let i = 0; i < count; i++) {
    const end = add(load(names, i ? ends[i - 1] + 1 : 0, ends[i]), ids, used)
    for (let j = used; j < end; j++) spelledOut[j] = buffer[j - used]
    starts[i + 1] = used = end
  }
  const regionIds: number[] = []
  const regionStarts = Uint32Array.from([0, ...regions.map((r) => {
    const text = regionText({ country: r.country, region: r.code, regionName: r.name })
    const own = new Uint16Array(NAME_MAX)
    regionIds.push(...own.subarray(0, add(load(text, 0, text.length), own, 0)))
    return regionIds.length
  })])

  const module = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm)
  const memory = new WebAssembly.Memory({ initial: 64 })
  const engine = new WebAssembly.Instance(module, { env: { memory } }).exports as unknown as Engine
  const nibbles = new WebAssembly.Instance(small, { env: { memory } }).exports as unknown as Nibbles
  let top = align(engine.__heap_base.value)
  const allocate = (size: number) => {
    const at = top
    top = align(top + size)
    const missing = Math.ceil((top - memory.buffer.byteLength) / PAGE)
    if (missing > 0) memory.grow(missing)
    return at
  }
  const put = (values: ArrayLike<number> & ArrayBufferView) => {
    const at = allocate(values.byteLength)
    new Uint8Array(memory.buffer).set(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), at)
    return at
  }
  const floats = (n: number) => allocate(4 * n)

  const sections = new Map<string, number>()
  let from = start
  const room = ([n, , inputs]: Tensor) => (inputs ? 4 + n / 2 : (n + 3) & ~3)
  const total = header.sections.reduce((sum, [, tensors]) => sum + tensors.reduce((n, t) => n + room(t), 0) + 4, 0)
  // The packed weights sit past the unpacked ones, where the tables below overwrite them.
  const packed = top + 4 * total
  const sectionsEnd = top
  top = packed
  put(bytes)
  top = sectionsEnd
  for (const [title, tensors] of header.sections) {
    let to = floats(tensors.reduce((sum, t) => sum + room(t), 0))
    sections.set(title, to)
    for (const tensor of tensors) {
      const [n, step, inputs = 0, outputs = 0] = tensor
      engine.unpack(packed + from, n, step, inputs, outputs, to)
      from += n
      to += 4 * room(tensor)
    }
  }
  const w = (title: string) => sections.get(title)!

  const spelled = new Uint16Array(3 * distinct)
  for (let t = 1; t < distinct; t++) {
    const key = keys[t]
    spelled.set([Math.floor(key / vocabulary / vocabulary), Math.floor(key / vocabulary) % vocabulary, key % vocabulary], 3 * t)
  }
  const kinds = [...new Set(spelled)]
  const seat = new Map(kinds.map((l, i) => [l, i]))
  const spelledAt = put(spelled)
  const idsAt = put(ids.subarray(0, used))
  const startsAt = put(starts)
  const tableAt = allocate(16 + 2 * distinct * D)
  const regionsAt = floats(regions.length * D)
  const country = new Map(nations.map((n, i) => [n, i]))
  const nationOf = Uint16Array.from(regions, (r) => country.get(r.country)!)
  const bucket = Uint8Array.from(atlas.populations, (p) => Math.round(p / 8))
  // The fields of World in engine.c.
  const world = put(Uint32Array.of(idsAt, startsAt, put(Uint16Array.from(regionOf, (r) => nationOf[r])), put(regionOf), put(bucket), tableAt, w("gate"), w("countries"), regionsAt, w("prior")))
  const vectors = allocate((count * D) / 2)
  const tokensAt = allocate(2 * QUERY_MAX)
  const states = floats(QUERY_MAX * d)
  const vector = floats(D)
  const best = allocate(4 * SHORTLIST)
  const scores = floats(SHORTLIST)
  const roomAt = floats(header.pair_blocks * 2 * QUERY_MAX * pair + (1 << 16))

  // Everything that only startup needs goes at the end, where queries never look.
  const compact = put(Uint16Array.from(spelled, (l) => seat.get(l)!))
  const regionIdsAt = put(Uint16Array.from(regionIds))
  const regionStartsAt = put(regionStarts)
  const usedAt = put(Uint16Array.from(kinds))
  const shares = floats(3 * kinds.length * header.trigram)
  let loudest = 0
  const trigrams = (step: number) => inPieces(distinct, 64, (from, to) => {
    loudest = Math.max(loudest, engine.trigrams(compact, from, to, usedAt, kinds.length, char, header.trigram, D, w("letters"), w("trigrams"), shares, step, tableAt))
  })
  trigrams(0)
  // A sum of 32 letters rarely exceeds 4 times the largest entry, and saturates if it does.
  trigrams(loudest / 8000)
  engine.regions(regionIdsAt, regionStartsAt, regions.length, D, tableAt, w("regions"), regionsAt)
  const narrow = allocate(2 * (64 + D * (nations.length + regions.length)))
  engine.narrows(world, nations.length, regions.length, D, narrow)
  const sizes = TABLES.reduce((a, b) => a + b)
  const lettersAt = vectors
  new Uint16Array(memory.buffer, lettersAt, used).set(spelledOut.subarray(0, used))
  const classesAt = put(CLASSES)
  const countsAt = align(lettersAt + 2 * used)
  new Uint8Array(memory.buffer, countsAt, 4 * sizes).fill(0)
  inPieces(count, 4096, (from, to) => engine.tally(lettersAt, startsAt, classesAt, from, to, countsAt))
  const runsOfLetters = new Uint32Array(memory.buffer, countsAt, sizes).slice()
  const piece = allocate(512 * D)
  const look = (from: number, to: number) => engine.places(world, nations.length, from, to, D, UNIT, narrow, piece - from * D)
  const average = new Float64Array(D)
  for (let k = 0; k < 64; k++) {
    const from = Math.floor(((count - 64) * k) / 63)
    look(from, from + 64)
    new Int8Array(memory.buffer, piece, 64 * D).forEach((x, i) => (average[i % D] += x / 64))
  }
  const averageAt = put(Int16Array.from(average, Math.round))
  inPieces(count, 512, (from, to) => {
    look(from, to)
    nibbles.pack(piece, to - from, D, averageAt, vectors + (from * D) / 2)
  })

  // Bit b says whether block b is attention, and a leading 1 marks the end.
  const pattern = [...header.blocks].reduce((bits, kind, b) => bits | (kind === "a" ? 1 << b : 0), 1 << header.blocks.length)
  const view = new DataView(memory.buffer)
  const [lifted] = new Float32Array(memory.buffer, w("lift"), 1)
  let n = 0
  let tokens: number[] = []
  const tokensOf = (text: string) => [...text].map((l) => token.get(l) ?? 1)
  const list = (k: number) => Array.from({ length: k }, (_, j) => ({ place: view.getUint32(best + 4 * j, true), score: view.getFloat32(scores + 4 * j, true) }))
  const shortlist = (places: ArrayLike<number>) => new Uint32Array(memory.buffer, best, SHORTLIST).set(places)

  return {
    /** Reads a query. The calls below then refer to it. Returns the logit for "not a place". */
    encode(text: string): number {
      tokens = tokensOf(normaliseQuery(text)).slice(0, QUERY_MAX)
      n = tokens.length
      if (!n) return Infinity
      new Uint16Array(memory.buffer, tokensAt, n).set(tokens)
      return engine.query(tokensAt, n, d, header.wide, header.heads, pattern, char, D, w("letters"), w("query"), states, vector)
    },
    /** The k places whose vectors fit best. One-byte vectors find a longer list, and full precision puts it in order. */
    search(k: number) {
      nibbles.search(vector, world, vectors, count, D, header.scale, UNIT, WIDE, best, scores)
      engine.rescore(vector, world, D, header.scale, WIDE, best, scores)
      return list(WIDE).sort((a, b) => b.score - a.score).slice(0, k)
    },
    /** The k of these places whose vectors fit best. */
    closest(places: number[], k: number) {
      const some = places.slice(0, SHORTLIST)
      shortlist(some)
      engine.rescore(vector, world, D, header.scale, some.length, best, scores)
      return list(some.length).sort((a, b) => b.score - a.score).slice(0, k).map((x) => x.place)
    },
    /** For any places: the search score at full precision, and the reader's score. */
    read(places: number[]) {
      shortlist(places)
      engine.rescore(vector, world, D, header.scale, places.length, best, scores)
      const marks = new Float32Array(memory.buffer, scores, places.length)
      const near = Array.from(marks, (score) => score - header.scale)
      const nearest = Math.max(...near)
      near.forEach((score, i) => (marks[i] = Math.max(score - nearest, -BEHIND)))
      const lift = lifted * Math.log1p(Math.max(0, -nearest))
      engine.read(tokensAt, states, n, d, D, pair, header.pair_wide, header.pair_heads, header.pair_blocks, world, spelledAt, best, scores, places.length, nations.length, w("reader"), roomAt)
      return list(places.length).map(({ place, score }, j) => ({ place, near: near[j], score: score - lift }))
    },
    tokensOf,
    /** Part of the query, as the model reads it. */
    textOf: ([from, to]: readonly [number, number]) => tokens.slice(from, to).map((t) => letters[t - 2] ?? " ").join(""),
    tokens: () => tokens,
    /** All names as query tokens, and where each begins. */
    spelledOut,
    starts,
    /** How often each run of up to four letters occurs in names, for chance.ts. */
    runsOfLetters,
    bytes: () => memory.buffer.byteLength,
    vector: () => new Float32Array(memory.buffer, vector, D).slice(),
  }
}
export type Model = ReturnType<typeof openModel>
