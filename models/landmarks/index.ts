// Finds sights in a search: openSights() for one country's, openIndex() for which countries may have one, and openWords() for how both read it. Used by packages/forward/src.
import { fold } from "../countries/engine/fold.ts"
import { band, hash, parity, INDEX_BITS, type Kind, KINDS, parts, printAt, printOf, PR28_MAGIC, STEP } from "./format.ts"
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

type Landmark = Pick<Sight, "name" | "lat" | "lng" | "views" | "kind">
export type SightSuggest = Landmark & { score: number }
export type SightSuggestOptions = { near?: { lat: number; lng: number }; kinds?: readonly Kind[] }
export type NearbySight = Landmark & { distanceKm: number }
export type NearbyOptions = { radiusMeters?: number; limit?: number; kinds?: readonly Kind[] }
export type Sights = {
  find(spans: Span[], limit?: number, exactOnly?: boolean): Sight[]
  suggest(prefix: string, limit?: number, options?: SightSuggestOptions): SightSuggest[]
  nearby(lat: number, lng: number, options?: NearbyOptions): NearbySight[]
}

export function openSights(bytes: Uint8Array, keyOf: (name: string) => string): Sights {
  let source: Uint8Array | undefined = bytes
  let data: Country
  function country() {
    if (source) {
      data = decode(source)
      source = undefined
    }
    return data
  }
  let find: Sights["find"] | undefined
  let suggest: Sights["suggest"] | undefined
  let nearby: Sights["nearby"] | undefined
  return {
    find: (spans, limit, exactOnly) => (find ??= buildFind(country(), keyOf))(spans, limit, exactOnly),
    suggest: (prefix, limit, options) => (suggest ??= buildSuggest(country()))(prefix, limit, options),
    nearby: (lat, lng, options) => (nearby ??= buildNearby(country()))(lat, lng, options),
  }
}

type Country = ReturnType<typeof decode>
function decode(bytes: Uint8Array) {
  const { head: [count, ...sizes], take } = parts(bytes, 9)
  const [text, lat, lng, views, types, counts, prints] = sizes.map(take)
  const names = new TextDecoder().decode(text).split("\n")
  const y = reader(lat), x = reader(lng)
  const lats = new Uint32Array(count), lngs = new Uint32Array(count)
  for (let s = 0; s < count; s++) {
    lats[s] = y()
    lngs[s] = x()
  }
  // Buffer.slice() can be a view in Node. Keep only the streams still needed.
  const popular = Uint8Array.from(views), kinds = Uint8Array.from(types)
  const aliases = Uint8Array.from(bytes.subarray(counts.byteOffset - bytes.byteOffset))
  const printSize = prints.length
  const latitude = (s: number) => lats[s] * STEP - 90
  const longitude = (s: number) => lngs[s] * STEP - 180
  const record = (s: number): Landmark => ({
    name: names[s], lat: latitude(s), lng: longitude(s), views: popular[s] / 8, kind: KINDS[kinds[s]],
  })
  return { count, names, popular, kinds, latitude, longitude, record, aliases, printSize }
}

function buildFind(country: Country, keyOf: (name: string) => string): Sights["find"] {
  const { count, names, popular, record, aliases, printSize } = country
  const counts = aliases.subarray(0, count), prints = aliases.subarray(count, count + printSize), halves = aliases.subarray(count + printSize)
  // Prints and whose they are, in order: PRINT_BITS of the name's, then the sight's number, then whether it's another name of it.
  const all = new Float64Array(count + prints.length / 3)
  for (let s = 0, p = 0, n = 0; s < count; s++) {
    all[n++] = printOf(keyOf(names[s])) * 2 ** 20 + 2 * s
    for (let i = 0; i < counts[s]; i++, p++) all[n++] = printAt(prints, halves, p) * 2 ** 20 + 2 * s + 1
  }
  all.sort()
  country.aliases = new Uint8Array(0)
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
      if (alike >= LEAST_ALIKE) out.push({ ...record(s), covered: (span.covered * both) / all, rest: span.rest, words: span.words, short: false, common: false, alike, lead: 0 })
    }
    out.sort((a, b) => b.alike - a.alike || b.views - a.views)
    // The lead here is over the next best in likeness, in the same measure.
    out.forEach((s, i) => (s.lead = i ? 8 * (s.alike - out[0].alike) : out[1] ? 8 * (s.alike - out[1].alike) : 20))
    return out.slice(0, most)
  }
  return function find(spans, limit = 6, exactOnly = false) {
    const out: Sight[] = []
    for (const { key, covered, rest, words, short, common } of spans) {
      const same = [...new Set(named(key, covered >= LEAST_OTHER))].sort((a, b) => popular[b] - popular[a])
      same.slice(0, 40).forEach((s, i) => out.push({ ...record(s), covered, rest, words, short, common, alike: 1, lead: i ? (popular[s] - popular[same[0]]) / 8 : same.length > 1 ? (popular[s] - popular[same[1]]) / 8 : 20 }))
      if (out.length >= limit && covered < 0.5) break
    }
    if (!exactOnly && !out.some((s) => s.covered > 0.8)) for (const span of spans.filter((s) => s.words > 1 && s.covered >= 0.5).slice(0, 4)) for (const s of similar(span, 2)) if (!out.some((o) => o.lat === s.lat && o.lng === s.lng)) out.push(s)
    return out
  }
}

const RAD = Math.PI / 180, EARTH_KM = 6371
function distanceKm(lat: number, lng: number, y: number, x: number) {
  const a = Math.sin((y - lat) * RAD / 2) ** 2 + Math.cos(lat * RAD) * Math.cos(y * RAD) * Math.sin((x - lng) * RAD / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.sqrt(Math.min(1, a)))
}

const normalized = (name: string) => fold(name).replaceAll(",", " ")
function buildSuggest({ count, names, record, kinds }: Country): Sights["suggest"] {
  // Keep one folded string per sight. A word boundary is its offset times count plus the record ID.
  const folded = names.map(normalized)
  const entries: number[] = []
  for (let id = 0; id < count; id++) {
    entries.push(id)
    for (let i = 0; i < folded[id].length; i++) {
      if (folded[id][i] === " ") entries.push((i + 1) * count + id)
    }
  }
  const suffix = (entry: number) => folded[entry % count].slice(Math.floor(entry / count))
  entries.sort((a, b) => {
    const left = suffix(a), right = suffix(b)
    return left < right ? -1 : left > right ? 1 : 0
  })
  function lowerBound(key: string) {
    let lo = 0, hi = entries.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (suffix(entries[mid]) < key) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  return (prefix, limit = 6, { near, kinds: allowed } = {}) => {
    const key = normalized(prefix)
    if (!key || limit <= 0) return []
    const matches = new Map<number, SightSuggest>()
    const end = lowerBound(key + "\uffff")
    for (let i = lowerBound(key); i < end; i++) {
      const entry = entries[i], id = entry % count
      if (allowed && !allowed.includes(KINDS[kinds[id]])) continue
      const sight = record(id)
      const boost = near ? 6 / (1 + distanceKm(near.lat, near.lng, sight.lat, sight.lng) / 10) : 0
      const score = sight.views + (entry < count ? 3 : 0) + 2 * key.length / suffix(entry).length + boost
      if ((matches.get(id)?.score ?? -Infinity) < score) matches.set(id, { ...sight, score })
    }
    return [...matches.values()].sort((a, b) => b.score - a.score).slice(0, limit)
  }
}

const DEFAULT_KINDS: readonly Kind[] = ["sight", "stop", "nature"]
const CELLS_PER_DEGREE = 20, COLUMNS = 360 * CELLS_PER_DEGREE
const cell = (degrees: number) => Math.floor(degrees * CELLS_PER_DEGREE)
const wrap = (column: number) => ((column % COLUMNS) + COLUMNS) % COLUMNS

function buildNearby({ count, latitude, longitude, kinds, popular, record }: Country): Sights["nearby"] {
  // A linked list per occupied cell costs one integer per sight, even in sparse regions.
  const heads = new Map<number, number>(), next = new Int32Array(count)
  for (let id = 0; id < count; id++) {
    const key = cell(latitude(id) + 90) * COLUMNS + wrap(cell(longitude(id) + 180))
    next[id] = heads.get(key) ?? -1
    heads.set(key, id)
  }
  return (lat, lng, { radiusMeters = 2000, limit = 3, kinds: allowed = DEFAULT_KINDS } = {}) => {
    if (!(Math.abs(lat) <= 90) || !Number.isFinite(lng) || !(radiusMeters >= 0) || limit <= 0) return []
    lng %= 360
    const radius = radiusMeters / 1000, angle = radius / EARTH_KM
    const dy = angle / RAD
    // A spherical cap touching either pole spans every longitude.
    const dx = Math.abs(lat) + dy >= 90 ? 180 : Math.asin(Math.sin(angle) / Math.cos(lat * RAD)) / RAD
    const south = cell(Math.max(0, lat + 90 - dy)), north = cell(Math.min(180, lat + 90 + dy))
    const west = cell(lng + 180 - dx), width = Math.min(COLUMNS, cell(lng + 180 + dx) - west + 1)
    const matches: { id: number; distance: number; score: number }[] = []
    function visit(head: number) {
      for (let id = head; id !== -1; id = next[id]) {
        if (!allowed.includes(KINDS[kinds[id]])) continue
        const distance = distanceKm(lat, lng, latitude(id), longitude(id))
        if (distance > radius) continue
        // Each doubling of distance beyond 250 m costs about two doublings of views.
        const score = popular[id] / 8 - 2 * Math.log2(1 + distance / 0.25)
        matches.push({ id, distance, score })
      }
    }
    if ((north - south + 1) * width > heads.size) {
      for (const [key, head] of heads) {
        const row = Math.floor(key / COLUMNS)
        if (row >= south && row <= north && wrap(key % COLUMNS - west) < width) visit(head)
      }
    } else {
      for (let row = south; row <= north; row++)
        for (let i = 0; i < width; i++) visit(heads.get(row * COLUMNS + wrap(west + i)) ?? -1)
    }
    matches.sort((a, b) => b.score - a.score || a.distance - b.distance)
    return matches.slice(0, limit).map(({ id, distance }) => ({ ...record(id), distanceKm: Math.round(distance * 1000) / 1000 }))
  }
}

export type Reader = { meaning: (word: string) => string; keyOf: (name: string) => string; spans(text: string): Span[] }
export function openWords(bytes: ArrayBuffer): Reader {
  const words: Words = JSON.parse(new TextDecoder().decode(bytes))
  const keyOf = keyMaker(words)
  const kinds = new Set([...Object.values(words.words), ...Object.values(words.endings)].map((w) => keyOf(w)))
  return { keyOf, meaning: (word) => words.words[fold(word)] ?? word, spans: (text) => spansOf(text, keyOf, kinds) }
}

export type Index = { countries(spans: Span[]): { country: string; covered: number }[] }
export function openIndex(buffer: ArrayBuffer): Index {
  if (buffer.byteLength < 16) throw new RangeError("sights index is too short")
  if (new DataView(buffer).getUint32(0, true) === PR28_MAGIC) return openRoutes(buffer)
  const { head: [codes, names, gapBytes, countryBytes, flagBytes], take } = parts(new Uint8Array(buffer), 5)
  const list = new TextDecoder().decode(take(2 * codes)), gap = reader(take(gapBytes))
  const who = take(countryBytes).slice(), more = take(flagBytes).slice()
  const at = new Uint32Array(names), first = new Uint32Array(names)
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

// The supplemental table has no membership bits. Probe only a whole name,
// and let the country's full 28-bit alias index decide whether it exists.
function openRoutes(buffer: ArrayBuffer): Index {
  if (buffer.byteLength < 16) throw new RangeError("sights route table is truncated")
  const { head: [, size, check, group], take } = parts(new Uint8Array(buffer), 4)
  if (!size || !group || check > 28) throw new RangeError("invalid sights route header")
  const count = Math.ceil(size / group)
  const codesBytes = 2 * size, treeBytes = 4 * (count - 1)
  if (16 + codesBytes + treeBytes + 9 > buffer.byteLength) throw new RangeError("sights route table is truncated")
  const codes = new TextDecoder().decode(take(codesBytes))
  const tree = new Uint16Array(take(treeBytes).slice().buffer)
  const limit = 2 * count - 1
  const state = new Uint8Array(limit)
  const stack = [limit - 1]
  while (stack.length) {
    const entry = stack.pop()!
    if (entry < 0) {
      state[~entry] = 2
      continue
    }
    if (entry >= limit) throw new RangeError("sights route node out of bounds")
    if (entry < count) continue
    if (state[entry] === 1) throw new RangeError("cyclic sights route tree")
    if (state[entry] === 2) continue
    state[entry] = 1
    stack.push(~entry)
    const base = 2 * (entry - count)
    const left = tree[base], right = tree[base + 1]
    if (left >= limit || right >= limit) throw new RangeError("sights route child out of bounds")
    stack.push(left, right)
  }
  const data = new DataView(buffer, 16 + codesBytes + treeBytes)
  const bits = (data.byteLength - 1) * 8
  if (bits < 64) throw new RangeError("sights route payload is truncated")
  function country(print: number) {
    let node = 2 * count - 2, verified = 0
    for (let depth = 0; node >= count || verified < check; depth++) {
      const { at, lo, hi } = band(print, depth, bits)
      const pos = at >>> 3, shift = at & 7
      const a = data.getUint32(pos, true), b = data.getUint32(pos + 4, true)
      const low = shift ? (a >>> shift) | (b << (32 - shift)) : a
      const high = shift ? (b >>> shift) | (data.getUint8(pos + 8) << (32 - shift)) : b
      const bit = parity((lo & low) ^ (hi & high))
      if (node >= count) node = tree[2 * (node - count) + bit]
      else if (bit !== ((print >>> verified++) & 1)) return
    }
    return codes.slice(2 * node * group, 2 * (node + 1) * group)
  }
  return { countries(spans) {
    const out: { country: string; covered: number }[] = []
    for (const span of spans) {
      if (!check && (span.covered < 1 || span.common)) break
      const matches = country(printOf(span.key))
      if (!matches) continue
      for (let i = 0; i < matches.length; i += 2) {
        const code = matches.slice(i, i + 2)
        if (!out.some(r => r.country === code)) out.push({ country: code, covered: span.covered })
      }
      if (span.covered === 1) break
    }
    return out
  } }
}
