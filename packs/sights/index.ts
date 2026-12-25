// Finds sights in a search: openSights() for one country's, openIndex() for which countries may have one, and openWords() for how both read it. Used by packs/join.
import { fold } from "../engine/fold.ts"
import { hash, INDEX_BITS, type Kind, KINDS, printOf, STEP } from "./format.ts"
import { keyMaker, type Words } from "./key.ts"

export type Sight = {
  name: string
  lat: number
  lng: number
  /** log2 of its page views in a year. */
  views: number
  kind: Kind
  /** Share of the search's letters that its name explains. */
  covered: number
  /** What the search says besides the name. */
  rest: string
  /** How many times more views, as log2, than the next sight that fits as well. 20 if there's none. */
  lead: number
  /** Words in its key. */
  words: number
  /** Whether that's three letters or fewer, "GMT". */
  short: boolean
  /** Whether the name is only a word that names of many sights have: "Museum", "Victoria". */
  common: boolean
  /** 1 if a name of it is in the search as it is, and less if they only share words: "Craiova International Airport" and "Craiova Airport". */
  alike: number
}
export type Span = { key: string; covered: number; rest: string; words: number; short: boolean; common: boolean }
const MOST_WORDS = 14, LONGEST = 8
/** Another name of a sight, known by its print only, has to explain this much. Prints of long searches would meet by chance too often. */
const LEAST_OTHER = 0.4
/** A word in more shown names than this doesn't bring up sights by itself, and a sight has to be at least this much like the search, by the weight of the words they share. */
const COMMON = 400, LEAST_ALIKE = 0.45

/** Every run of words in a search that could be a sight's name, the longest first. */
export function spansOf(text: string, keyOf: (name: string) => string, kinds: Set<string>): Span[] {
  const words = fold(text.replace(/\([^)]*\)/g, " ")).split(/[ ,]+/).filter(Boolean).slice(0, MOST_WORDS)
  const letters = words.map((w) => w.replace(/[^\p{L}\p{N}]/gu, "").length)
  const total = letters.reduce((a, b) => a + b, 0)
  const spans = new Map<string, Span>()
  for (let length = Math.min(LONGEST, words.length); length > 0; length--)
    for (let i = 0; i + length <= words.length; i++) {
      const key = keyOf(words.slice(i, i + length).join(" "))
      const size = key.replace(/ /g, "").length
      // "Museum" beside other words is a kind of sight and not one.
      const common = kinds.has(key)
      if (size < 2 || /^[\d ]+$/.test(key) || (common && length < words.length) || spans.has(key)) continue
      let covered = 0
      for (let w = i; w < i + length; w++) covered += letters[w]
      spans.set(key, { key, covered: covered / total, rest: [...words.slice(0, i), ...words.slice(i + length)].join(" "), words: key.split(" ").length, short: size < 4 && /^[a-z0-9 ]+$/.test(key), common })
    }
  return [...spans.values()].sort((a, b) => b.covered - a.covered)
}

function reader(bytes: Uint8Array) {
  let p = 0
  return () => {
    let value = 0
    for (let scale = 1; ; scale *= 128) {
      const byte = bytes[p++]
      if (byte === undefined) throw new Error("a file of sights ends too early")
      value += (byte & 127) * scale
      if (byte < 128) return value
    }
  }
}
function parts(bytes: Uint8Array, count: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), head = Array.from({ length: count }, (_, i) => view.getUint32(4 * i, true))
  return { head, take: ((at) => (length: number) => bytes.subarray(at, (at += length)))(4 * count) }
}

export type Sights = { find(spans: Span[], limit?: number): Sight[] }
export function openSights(bytes: Uint8Array, keyOf: (name: string) => string): Sights {
  const { head: [count, ...sizes], take } = parts(bytes, 9)
  const [text, lat, lng, views, kinds, counts, prints, halves] = sizes.map(take)
  const names = new TextDecoder().decode(text).split("\n")
  // Prints and whose they are, in order: PRINT_BITS of the name's, then the sight's number, then whether it's another name of it.
  const all = new Float64Array(count + prints.length / 3)
  const [lats, lngs] = [new Float64Array(count), new Float64Array(count)], [y, x] = [reader(lat), reader(lng)]
  const popular = views.slice()
  for (let s = 0, p = 0, n = 0; s < count; s++) {
    lats[s] = y() * STEP - 90
    lngs[s] = x() * STEP - 180
    all[n++] = printOf(keyOf(names[s])) * 2 ** 20 + 2 * s
    for (let i = 0; i < counts[s]; i++, p++) all[n++] = ((prints[3 * p] | (prints[3 * p + 1] << 8) | (prints[3 * p + 2] << 16)) + ((halves[p >> 1] >> (p & 1 ? 4 : 0)) & 15) * 2 ** 24) * 2 ** 20 + 2 * s + 1
  }
  all.sort()
  function named(key: string, others: boolean) {
    const from = printOf(key) * 2 ** 20
    let [low, high] = [0, all.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (all[middle] < from) low = middle + 1
      else high = middle
    }
    const found: number[] = []
    for (; low < all.length && all[low] < from + 2 ** 20; low++) if (others || (all[low] - from) % 2 === 0) found.push(Math.floor((all[low] - from) / 2))
    return found
  }
  /** For every word, the sights whose shown name has it. Made when it's first needed. */
  let having: Map<string, number[]> | undefined
  const weigh = (word: string) => Math.log((count + 1) / ((having!.get(word)?.length ?? 0) + 0.5))
  /** Sights whose shown name shares most of its words with a span. */
  function similar(span: Span, most: number): Sight[] {
    if (!having) {
      having = new Map()
      for (let s = 0; s < count; s++) for (const word of keyOf(names[s]).split(" ")) (having.get(word) ?? having.set(word, []).get(word)!).push(s)
    }
    const said = span.key.split(" "), all = said.reduce((a, w) => a + weigh(w), 0), shared = new Map<number, number>()
    for (const word of said) {
      const list = having.get(word)
      // "Church" says little and is in thousands of names. What it adds is counted below.
      if (list && list.length <= COMMON) for (const s of list) shared.set(s, 0)
    }
    const out: Sight[] = []
    for (const s of shared.keys()) {
      const own = keyOf(names[s]).split(" "), both = own.reduce((a, w) => a + (said.includes(w) ? weigh(w) : 0), 0), alike = both / (all + own.reduce((a, w) => a + weigh(w), 0) - both)
      if (alike >= LEAST_ALIKE) out.push({ name: names[s], lat: lats[s], lng: lngs[s], views: popular[s] / 8, kind: KINDS[kinds[s]], covered: (span.covered * both) / all, rest: span.rest, words: span.words, short: false, common: false, alike, lead: 0 })
    }
    out.sort((a, b) => b.alike - a.alike || b.views - a.views)
    // The lead here is over the next best in likeness, in the same measure.
    out.forEach((s, i) => (s.lead = i ? 8 * (s.alike - out[0].alike) : out[1] ? 8 * (s.alike - out[1].alike) : 20))
    return out.slice(0, most)
  }
  return {
    find(spans, limit = 6) {
      const out: Sight[] = []
      for (const { key, covered, rest, words, short, common } of spans) {
        const same = [...new Set(named(key, covered >= LEAST_OTHER))].sort((a, b) => popular[b] - popular[a])
        same.slice(0, 40).forEach((s, i) => out.push({ name: names[s], lat: lats[s], lng: lngs[s], views: popular[s] / 8, kind: KINDS[kinds[s]], covered, rest, words, short, common, alike: 1, lead: i ? (popular[s] - popular[same[0]]) / 8 : same.length > 1 ? (popular[s] - popular[same[1]]) / 8 : 20 }))
        if (out.length >= limit && covered < 0.5) break
      }
      if (!out.some((s) => s.covered > 0.8)) for (const span of spans.filter((s) => s.words > 1 && s.covered >= 0.5).slice(0, 4)) for (const s of similar(span, 2)) if (!out.some((o) => o.lat === s.lat && o.lng === s.lng)) out.push(s)
      return out
    },
  }
}

export type Reader = { keyOf: (name: string) => string; spans(text: string): Span[] }
export function openWords(bytes: ArrayBuffer): Reader {
  const words: Words = JSON.parse(new TextDecoder().decode(bytes))
  const keyOf = keyMaker(words)
  const kinds = new Set([...Object.values(words.words), ...Object.values(words.endings)].map((w) => keyOf(w)))
  return { keyOf, spans: (text) => spansOf(text, keyOf, kinds) }
}

export type Index = { countries(spans: Span[]): { country: string; covered: number }[] }
export function openIndex(buffer: ArrayBuffer): Index {
  const { head: [codes, names, ...sizes], take } = parts(new Uint8Array(buffer), 5)
  const list = new TextDecoder().decode(take(2 * codes)), [gaps, who, more] = sizes.map(take)
  const at = new Uint32Array(names), first = new Uint32Array(names), gap = reader(gaps)
  for (let n = 0, bits = 0, e = 0; n < names; n++) {
    at[n] = bits += gap()
    first[n] = e
    while (more[e >> 3] & (1 << (e & 7))) e++
    e++
  }
  return {
    countries(spans) {
      const out: { country: string; covered: number }[] = []
      for (const { key, covered } of spans) {
        const wanted = hash(key)[0] >>> (32 - INDEX_BITS)
        let [low, high] = [0, names]
        while (low < high) {
          const middle = (low + high) >> 1
          if (at[middle] < wanted) low = middle + 1
          else high = middle
        }
        if (at[low] !== wanted) continue
        for (let e = first[low]; ; e++) {
          const country = list.slice(2 * who[e], 2 * who[e] + 2)
          if (!out.some((o) => o.country === country)) out.push({ country, covered })
          if (!(more[e >> 3] & (1 << (e & 7)))) break
        }
      }
      return out
    },
  }
}
