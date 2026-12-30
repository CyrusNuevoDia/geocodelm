// Reads one country's pack: openPack(bytes).find("Shibuya, Tokyo"). No dependencies, and the same in Node, browsers and Workers.
import { fold, folder, RUNS_ON } from "./fold.ts"
import { alphabet, HASH, mix, restore, STREAMS, unpatch, type Header, type Stream } from "./format.ts"
import { groupBy, openPack as openAsian, prefixRange, suggestions } from "../rules/asia/open.ts"
import { release } from "../rules/asia/read.ts"
import { RANK, SURE } from "./weights.ts"

export type MatchEvidence = {
  /** An exact normalized name or stored postcode, without guessing. */
  exact: boolean
  /** Spelling edit distance, including transpositions. */
  edits: 0 | 1 | 2
  /** The pack substituted a nearby stored postcode. */
  guessedCode?: boolean
  /** The postcode was far from this town or area. */
  farCode?: boolean
  /** Only the postcode matched, leaving words unexplained. */
  codeOnly?: boolean
  /** The matched postcode for a postcode result. */
  postcode?: string
}

export type SuggestOptions = {
  near?: { lat: number; lng: number }
  kinds?: readonly ("country" | "town" | "area" | "postcode")[]
}

export type SuggestHit = {
  name: string
  region: string | null
  country: string
  lat: number
  lng: number
  kind: "country" | "town" | "area" | "postcode"
  size?: number
  postcode?: string
  /** Comparable relevance score (higher is better). */
  score: number
}

export type Found = {
  name: string
  region: string | null
  country: string
  lat: number
  lng: number
  kind: "town" | "area" | "postcode"
  /** Chance that this is right, given that the country is. Comparable between packs. */
  confidence: number
  /** Share of the search's letters that this answer explains. */
  covered: number
  /** About log10 of its people. */
  size?: number
  evidence?: MatchEvidence
}
export type Pack = {
  country: string
  /** exactOnly skips spelling recovery and excludes guessed names and postcodes. */
  find(text: string, limit?: number, exactOnly?: boolean): Found[]
  suggest(prefix: string, limit?: number, options?: SuggestOptions): SuggestHit[]
  /** Permanently release owned buffers after the last reader has finished. Never call on a shared or cached pack. */
  dispose?(): void
  /** The region of the town nearest to a point. */
  regionAt(lat: number, lng: number): string | null
}
/** What the fitting script sees. */
export type Candidate = { place: number; lat: number; lng: number; score: number; features: number[]; sure: number[] }

/** One number each, for a candidate. Shares are of the search's letters. */
export const FEATURES = [
  "own", "area", "near", "postcode near", "size", "is area", "is a region", "is the country", "is postcode", "one letter off", "two letters off",
  "ending guessed", "another ending", "starts the search", "other name", "fills its part", "in a street", "in order", "explains all",
  "ends it, after a street", "town with a kind", "area with a kind", "named after its town", "near a village",
  "far from the postcode", "before what's near", "the country's name",
] as const

const LONGEST = { words: 8, letters: 14 }
const UNITS = 31 // one bit each in a mask
const AROUND = [-20, 0, 20].flatMap((y) => [-20, 0, 20].map((x) => [y, x]))
const REACH = 27 // steps of about a kilometre
const TOWN = 10 // weight of a town of 2,000
const lowest = (mask: number) => 31 - Math.clz32(mask & -mask)

/** Han, kana and hangul names have a format and a reader of their own, and those packs start with "ASIA". */
export function openPack(buffer: ArrayBuffer): Pack {
  const own = new DataView(buffer).getUint32(0) === 0x41534941
  return own ? openAsian(buffer) : openReader(buffer)
}

export function openReader(buffer: ArrayBuffer): Pack & { explain(text: string, keep?: number): Candidate[] } {
  const all = new Uint8Array(buffer)
  const headLength = new DataView(buffer).getUint32(0, true)
  const utf8 = new TextDecoder()
  const header: Header = JSON.parse(utf8.decode(all.subarray(4, 4 + headLength)))
  const streams = {} as Record<Stream, Uint8Array>
  let at = 4 + headLength
  // A callback here would capture the input in the same context as find and suggest.
  for (let i = 0; i < STREAMS.length; i++) streams[STREAMS[i]] = all.subarray(at, (at += header.sizes[i] ?? 0))
  const { areas, towns, codes, digits, step, reading } = header
  const { encode, decode } = alphabet(header.alphabet)
  const places = areas + towns
  const rules = folder(reading)

  const unpack = (from: Uint8Array, out: Int16Array) => {
    for (let i = 0, p = 0; i < out.length; i++) {
      let z = from[p++]
      if (z === 255) z = from[p++] | (from[p++] << 8)
      out[i] = z & 1 ? -(z + 1) / 2 : z / 2
    }
  }

  // Where everything is, in steps from the middle of the country.
  const parent = areas <= 32768 ? new Int16Array(areas) : new Int32Array(areas)
  const [lats, lngs] = [new Int16Array(places), new Int16Array(places)]
  {
    unpack(streams.areaLat, lats.subarray(0, areas))
    unpack(streams.areaLng, lngs.subarray(0, areas))
    const path = [0]
    for (let i = 0; i < areas; i++) {
      const depth = streams.depth[i]
      path[depth] = i
      parent[i] = depth ? path[depth - 1] : -1
      if (!depth) continue
      lats[i] += lats[parent[i]]
      lngs[i] += lngs[parent[i]]
    }
  }
  // Copies, so that the file itself can be let go.
  const [low, high, top, areaWeights, weights, oddGap, oddText, codeTown] = [streams.areaLow, streams.areaHigh, streams.areaTop, streams.areaWeight, streams.weight, streams.oddGap, streams.oddText, streams.codeTown].map((s) => s.slice())
  const areaOf = (place: number) => (place < areas ? parent[place] : low[place - areas] | (high[place - areas] << 8) | ((top[place - areas] ?? 0) << 16))
  {
    unpack(streams.lat, lats.subarray(areas))
    unpack(streams.lng, lngs.subarray(areas))
    for (let t = 0; t < towns; t++) {
      const area = areaOf(areas + t)
      lats[areas + t] += lats[area]
      lngs[areas + t] += lngs[area]
    }
  }
  const [codeLats, codeLngs] = [new Int16Array(codes), new Int16Array(codes)]
  {
    unpack(streams.codeLat, codeLats)
    unpack(streams.codeLng, codeLngs)
    for (let i = 0, y = 0, x = 0; i < codes; i++) {
      codeLats[i] = y += codeLats[i]
      codeLngs[i] = x += codeLngs[i]
    }
  }
  const weightOf = (place: number) => (place < areas ? areaWeights[place] : weights[place - areas])

  // Every name once per place, but a name that many towns share as their main one is stored once, for a run of places.
  const { chars, heads, starts, owners, next, lengths, townKeys, altKeys, codeKeys, keys } = readNames(streams, areas, towns, digits ? 0 : codes)
  const buckets = heads.length
  /** How many places have this key: the towns up to the next key's. */
  const sharers = (key: number) => (key < townKeys || key >= altKeys ? 1 : (key + 1 < altKeys ? owners[key + 1] : places) - owners[key])

  let sorted: Uint32Array | Float64Array | undefined // postcodes, when they're numbers
  if (digits) {
    sorted = digits <= 9 ? new Uint32Array(codes) : new Float64Array(codes)
    for (let i = 0, p = 0, value = 0; i < codes; i++) {
      for (let scale = 1; ; scale *= 128) {
        const byte = streams.code[p++]
        value += (byte & 127) * scale
        if (byte < 128) break
      }
      sorted[i] = value
    }
  }
  /** The last postcode that isn't above this one. */
  const codeBelow = (code: number) => {
    let [low, high] = [0, codes]
    while (low < high) {
      const middle = (low + high) >> 1
      if (sorted![middle] <= code) low = middle + 1
      else high = middle
    }
    return low - 1
  }

  // Names as they're written, put together only when one is shown.
  const keyText = (key: number) => decode(chars.subarray(starts[key], starts[key + 1]))
  const postcode = (id: number) => sorted ? String(sorted[id]).padStart(digits, "0") : keyText(codeKeys + id).toUpperCase()
  function table(text: string) {
    const out = new Map<string, string>()
    for (let start = 0; start < text.length; ) {
      const tab = text.indexOf("\t", start), end = text.indexOf("\n", tab)
      out.set(text.slice(start, tab), text.slice(tab + 1, end < 0 ? text.length : end))
      if (end < 0) break
      start = end + 1
    }
    return out
  }
  function spellings() {
    // Store patch offsets instead of decoding tens of thousands of strings on the first hit.
    const ids = new Uint32Array(oddGap.length), offsets = new Uint32Array(oddGap.length + 1)
    let count = 0, place = 0, offset = 0
    for (let p = 0; p < oddGap.length; ) {
      for (let shift = 0; ; shift += 7) {
        const byte = oddGap[p++]
        place += (byte & 127) << shift
        if (byte < 128) break
      }
      ids[count] = place
      offsets[count++] = offset
      while (offset < oddText.length && oddText[offset] !== 10) offset++
      offset++
    }
    offsets[count] = offset
    return { forms: table(header.forms), joins: table(header.joins), ids, offsets, count }
  }
  let spelling: ReturnType<typeof spellings> | undefined
  const written = (place: number) => {
    const { forms, joins, ids, offsets, count } = spelling ??= spellings()
    let key = place
    if (place >= areas) {
      let [low, high] = [townKeys, altKeys]
      while (low < high) {
        const middle = (low + high) >> 1
        if (owners[middle] <= place) low = middle + 1
        else high = middle
      }
      key = low - 1
    }
    const plain = restore(keyText(key), forms, joins)
    let lo = 0, hi = count
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (ids[mid] < place) lo = mid + 1
      else hi = mid
    }
    return lo < count && ids[lo] === place ? unpatch(plain, utf8.decode(oddText.subarray(offsets[lo], offsets[lo + 1] - 1))) : plain
  }

  // Postcodes store a rank among nearby towns. Share the completion grid with
  // address lookups so a batch doesn't rescan every town for every postcode.
  // Hash collisions just add distant candidates.
  const cell = (y: number, x: number) => Math.floor(y / REACH) * 128 + Math.floor(x / REACH)
  let grid: ReturnType<typeof groupBy> | undefined
  function townOf(code: number) {
    const nearest: { place: number; far: number }[] = []
    const count = (codeTown[code] ?? 0) + 1
    const consider = (place: number) => {
      const far = (lats[place] - codeLats[code]) ** 2 + (lngs[place] - codeLngs[code]) ** 2
      let to = nearest.length
      // Equal distances are ordered by town ID, even when we visit cells out of order.
      while (to && (nearest[to - 1].far > far || (nearest[to - 1].far === far && nearest[to - 1].place > place))) to--
      if (to === count) return
      nearest.splice(to, 0, { place, far })
      if (nearest.length > count) nearest.pop()
    }
    if (towns > 2000) {
      grid ??= groupBy(towns, 16384, (i) => cell(lats[areas + i], lngs[areas + i]) & 16383)
      const at = cell(codeLats[code], codeLngs[code])
      for (let dy = -128; dy <= 128; dy += 128)
        for (let dx = -1; dx <= 1; dx++) {
          const bucket = (at + dy + dx) & 16383
          for (let i = grid.starts[bucket]; i < grid.starts[bucket + 1]; i++) consider(areas + grid.order[i])
        }
      // Outside the nine cells a town must be at least REACH steps away.
      if (nearest.length === count && nearest[count - 1].far < REACH ** 2) return nearest[count - 1].place
      nearest.length = 0
    }
    for (let place = areas; place < places; place++) consider(place)
    return nearest.at(-1)?.place ?? 0
  }

  const phrases = (list: string[] = []) => list.map((w) => split(fold(w), encode).units.map((u) => u.text)).filter((p) => p.length)
  const generic = phrases(reading.generic)
  const endings = generic.map((p) => encode(p.join("")))
  const tails = (reading.tails ?? []).map(fold).sort((a, b) => b.length - a.length)
  const tailBytes = tails.map((t) => encode(t))
  const noise = phrases(reading.noise)
  const [streetBefore, streetAfter] = [phrases(reading.streets?.before), phrases(reading.streets?.after)]

  type Match = { mask: number; key: number; owner: number; count: number; kind: 0 | 1 | 2; edits: number; guessed: number; clash: number; alt: number; told: number }
  const probe = new Uint8Array(1024)

  /** All keys spelled like the first `length` letters of `probe`. */
  function each(length: number, hash: number, found: (key: number) => void) {
    for (let key = heads[(hash ^ (hash >>> 15)) & (buckets - 1)]; key >= 0; key = next[key]) {
      if (lengths[key] !== length) continue
      let [i, n] = [starts[key], 0]
      for (; i < starts[key + 1]; i++) {
        if (chars[i] === 32) continue
        if (chars[i] !== probe[n]) break
        n++
      }
      if (n === length) found(key)
    }
  }

  const rows = [new Uint8Array(256), new Uint8Array(256), new Uint8Array(256)]
  /** Letters to change, add, drop or swap to get from `probe` to a key, or more than `limit`. */
  function edits(length: number, key: number, limit: number) {
    let [older, before, now] = rows
    for (let j = 0; j <= length; j++) before[j] = j
    let [n, last] = [0, 0]
    for (let i = starts[key]; i < starts[key + 1]; i++) {
      const c = chars[i]
      if (c === 32) continue
      now[0] = ++n
      let least = n
      for (let j = 1; j <= length; j++) {
        let cost = Math.min(before[j] + 1, now[j - 1] + 1, before[j - 1] + (probe[j - 1] === c ? 0 : 1))
        if (n > 1 && j > 1 && probe[j - 1] === last && probe[j - 2] === c) cost = Math.min(cost, older[j - 2] + 1)
        now[j] = cost
        if (cost < least) least = cost
      }
      if (least > limit) return limit + 1
      last = c
      ;[older, before, now] = [before, now, older]
    }
    return before[length]
  }

  function matchAll({ units, flat }: Split, labels: Labels, exactOnly: boolean) {
    const matches: Match[] = []
    const add = (key: number, mask: number, edits: number, guessed: number, clash: number, told = 0) => {
      const kind = key < townKeys ? 1 : key >= codeKeys ? 2 : key < altKeys || owners[key] >= areas ? 0 : 1
      matches.push({ mask, key, owner: owners[key], count: sharers(key), kind, edits, guessed, clash, alt: key >= altKeys && key < codeKeys ? 1 : 0, told })
    }
    for (let i = 0; i < units.length; i++) {
      let mask = 0
      for (let j = i; j < units.length && units[j].part === units[i].part; j++) {
        const length = units[j].end - units[i].start
        if (j - i >= (units[i].runsOn ? LONGEST.letters : LONGEST.words) || length > 60) break
        mask |= 1 << j
        let hash = HASH
        for (let n = 0; n < length; n++) hash = mix(hash, (probe[n] = flat[units[i].start + n]))
        // What follows or precedes the run and only says what kind of thing it is.
        const after = labels.genericAt(j + 1, units[i].part)
        const wide = mask | after | labels.genericBefore(i - 1, units[i].part)
        const told = wide === mask ? 0 : 1
        each(length, hash, (key) => add(key, wide, 0, 0, 0, told))
        if (sorted && length === digits && units[i].digit) {
          // Many lists have one code for a whole town and leave its others out. The next one below is the likeliest to be in the same town.
          const code = +units.slice(i, j + 1).map((u) => u.text).join("")
          const owner = codeBelow(code)
          const guessed = owner >= 0 && sorted[owner] !== code ? 1 : 0
          if (owner >= 0 && (!guessed || (!exactOnly && code - sorted[owner] < 10 ** (digits - 1)))) matches.push({ mask, key: -1, owner, count: 1, kind: 2, edits: 0, guessed, clash: 0, alt: 0, told: 0 })
        }
        if (exactOnly || length < 2 || units[j].digit) continue
        for (const tail of units[j].runsOn ? tailBytes : endings) {
          let longer = hash
          for (let n = 0; n < tail.length; n++) longer = mix(longer, (probe[length + n] = tail[n]))
          each(length + tail.length, longer, (key) => add(key, wide, 0, 1, after ? 1 : 0, told))
        }
        if (!units[i].runsOn && length > 2)
          for (const lead of endings) {
            let hash = HASH
            for (let n = 0; n < lead.length + length; n++) hash = mix(hash, (probe[n] = n < lead.length ? lead[n] : flat[units[i].start + n - lead.length]))
            each(lead.length + length, hash, (key) => add(key, wide, 0, 1, after ? 1 : 0, told))
          }
      }
    }
    return { matches, add }
  }

  // Keep the letter masks in length order so each probe scans just the plausible buckets.
  function byLength() {
    const { starts: offsets, order } = groupBy(codeKeys, 256, (key) => lengths[key])
    const marks = order.map((key) => {
      let mask = 0
      for (let p = starts[key]; p < starts[key + 1]; p++) if (chars[p] !== 32) mask |= 1 << (chars[p] & 31)
      return mask
    })
    return { offsets, order, marks }
  }
  let lengthBuckets: ReturnType<typeof byLength> | undefined
  /** Names a letter or two off, for the parts of the search that nothing explains yet. */
  function misspelt({ units, flat }: Split, labels: Labels, known: number, add: (key: number, mask: number, edits: number, guessed: number, clash: number) => void) {
    const runs: { i: number; j: number; mask: number; length: number }[] = []
    for (let i = 0; i < units.length; i++)
      for (let j = i, mask = 0; j < Math.min(i + 4, units.length) && units[j].part === units[i].part; j++) {
        if (units[j].digit || units[j].runsOn) break
        mask |= 1 << j
        const length = units[j].end - units[i].start
        if (length >= 5 && length < 60 && mask & ~known & ~labels.dull) runs.push({ i, j, mask, length })
      }
    if (!runs.length) return
    const { offsets, order, marks } = lengthBuckets ??= byLength()
    runs.sort((a, b) => a.j - a.i - (b.j - b.i) || b.length - a.length)
    for (const { i, mask, length } of runs.slice(0, 10)) {
      let mark = 0
      for (let n = 0; n < length; n++) mark |= 1 << ((probe[n] = flat[units[i].start + n]) & 31)
      const limit = length >= 8 ? 2 : 1
      const lo = offsets[length - limit], hi = offsets[length + limit + 1]
      const cap = 2 * limit
      for (let p = lo; p < hi; p++) {
        let x = marks[p] ^ mark
        x -= (x >>> 1) & 0x55555555
        x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
        if ((((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24 > cap) continue
        const key = order[p]
        const off = edits(length, key, limit)
        if (off <= limit && off) add(key, mask, off, 0, 0)
      }
    }
  }

  function search(text: string, keep: number, exactOnly = false): Candidate[] {
    const parts = split(rules.search(text), encode)
    const { units } = parts
    if (!units.length) return []
    const labels = label(units, { generic, noise, streetBefore, streetAfter, tails, digits })
    const weights = units.map((u, i) => (u.digit || labels.noise & (1 << i) ? 0 : (u.runsOn ? 3 : 2 + Math.min(10, u.text.length)) * (labels.dull & (1 << i) ? 0.3 : 1)))
    const total = weights.reduce((a, b) => a + b, 0)
    const share = (mask: number) => {
      let sum = 0
      for (let i = 0; mask; i++, mask >>>= 1) if (mask & 1) sum += weights[i]
      return total ? sum / total : 0
    }
    const { matches, add } = matchAll(parts, labels, exactOnly)
    let best = rank(matches)
    // Only a search that isn't explained yet is read for misspellings: that takes longer than all the rest.
    const explained = best[0] ? best[0].features[0] + best[0].features[1] + best[0].features[2] : 0
    if (!exactOnly && explained < 0.9 && total) {
      const count = matches.length
      misspelt(parts, labels, best[0]?.known ?? 0, add)
      if (matches.length > count) best = rank(matches)
    }
    return best

    function rank(matches: Match[]) {
      const areaMask = new Map<number, number>()
      const cells = new Map<number, number>()
      const villages = new Map<number, number>()
      const codesFound = matches.filter((m) => m.kind === 2)
      /** What the towns inside an area explain by their own names. */
      const inside = new Map<number, number>()
      const cell = (y: number, x: number) => Math.floor(y / 20) * 4096 + Math.floor(x / 20)
      const spread = (to: Map<number, number>, y: number, x: number, mask: number) => {
        const at = cell(y, x)
        to.set(at, (to.get(at) ?? 0) | mask)
      }
      const around = (from: Map<number, number>, y: number, x: number) => {
        const at = cell(y, x)
        let mask = 0
        for (let dy = -4096; dy <= 4096; dy += 4096) for (let dx = -1; dx <= 1; dx++) mask |= from.get(at + dy + dx) ?? 0
        return mask
      }
      for (const m of matches) {
        if (m.kind === 1) {
          areaMask.set(m.owner, (areaMask.get(m.owner) ?? 0) | m.mask)
          // Many towns come without the code of their district, but they lie near its middle.
          if (parent[m.owner] > 0) for (const [dy, dx] of AROUND) spread(cells, lats[m.owner] + dy, lngs[m.owner] + dx, m.mask)
        }
        else if (m.kind === 0)
          for (let i = m.owner; i < m.owner + m.count; i++) {
            if (!m.edits) for (let area = areaOf(i); area > 0; area = parent[area]) inside.set(area, (inside.get(area) ?? 0) | m.mask)
            spread(weightOf(i) >= TOWN ? cells : villages, lats[i], lngs[i], m.mask)
            // What lies around a city of half a million or more reaches further.
            if (weightOf(i) >= 17) for (const [dy, dx] of AROUND) spread(cells, lats[i] + dy, lngs[i] + dx, m.mask)
          }
      }
      const chains = new Map<number, number>()
      const chain = (area: number): number => {
        if (area < 0) return 0
        const known = chains.get(area)
        if (known !== undefined) return known
        const mask = (areaMask.get(area) ?? 0) | chain(parent[area])
        chains.set(area, mask)
        return mask
      }
      const top: (Candidate & { known: number; mask: number })[] = []
      const seen = new Map<number, number>()
      const f = new Array<number>(FEATURES.length).fill(0)
      const wholes = labels.parts
      const nation = areaMask.get(0) ?? 0
      // Only the last postcode counts here: an earlier one may be a house number.
      const lastCode = codesFound.filter((c) => !c.guessed).reduce<Match | undefined>((a, b) => (a && lowest(a.mask) > lowest(b.mask) ? a : b), undefined)
      for (const m of matches) {
        const own = share(m.mask)
        if (!own && total && m.kind !== 2) continue
        const fills = wholes.some((p) => p === (p & m.mask)) ? 1 : 0
        const street = m.mask & labels.street ? 1 : 0
        const starts = m.mask & labels.first && !labels.streety ? 1 : 0
        const ends = m.mask & labels.last && labels.streety ? 1 : 0
        const runsOn = units[31 - Math.clz32(m.mask)].runsOn
        for (let n = 0; n < m.count; n++) {
          const id = m.owner + n
          const code = m.kind === 2
          const [y, x] = code ? [codeLats[id], codeLngs[id]] : [lats[id], lngs[id]]
          const byArea = code ? 0 : chain(areaOf(id)) & ~m.mask
          let [byCode, closeness] = [0, 0]
          if (!code)
            for (const c of codesFound) {
              if (c.mask & m.mask) continue
              const close = 1 - Math.hypot(codeLats[c.owner] - y, codeLngs[c.owner] - x) / REACH
              if (close <= 0) continue
              byCode |= c.mask
              if (close > closeness) closeness = close
            }
          const byNear = (around(cells, y, x) | byCode) & ~m.mask
          const all = own + share(byArea | byNear)
          f[0] = own
          f[1] = share(byArea)
          f[2] = share(byNear & ~byArea)
          f[3] = closeness
          f[4] = code ? 0 : weightOf(id) / 20
          f[5] = m.kind === 1 ? 1 : 0
          f[6] = m.kind === 1 && id && !parent[id] ? 1 : 0
          f[7] = m.kind === 1 && !id ? 1 : 0
          f[8] = code ? 1 : 0
          f[9] = m.edits === 1 ? 1 : 0
          f[10] = m.edits === 2 ? 1 : 0
          f[11] = m.guessed
          f[12] = m.clash
          f[13] = starts
          f[14] = m.alt
          f[15] = fills
          f[16] = street
          // "Springfield, Illinois", but 四川省成都市.
          f[17] = byArea && runsOn === (lowest(byArea) < lowest(m.mask)) ? 1 : 0
          f[18] = all > 0.999 ? 1 : 0
          f[19] = ends
          f[20] = m.told && m.kind === 0 ? 1 : 0
          f[21] = m.told && m.kind === 1 ? 1 : 0
          f[22] = m.kind === 1 && ((inside.get(id) ?? 0) & m.mask) === m.mask ? 1 : 0
          f[24] = lastCode && !code && !(lastCode.mask & m.mask) && (m.kind === 0 || parent[id] > 0) && Math.hypot(codeLats[lastCode.owner] - y, codeLngs[lastCode.owner] - x) > (m.kind ? 2 : 1) * REACH ? 1 : 0
          f[25] = byNear && !runsOn && lowest(byNear) > lowest(m.mask) ? 1 : 0
          f[26] = nation && own < 0.999 && !(m.mask & ~nation) && !(m.kind === 1 && !id) ? 1 : 0
          f[23] = share(around(villages, y, x) & ~(m.mask | byArea | byNear))
          let score = 0
          for (let i = 0; i < f.length; i++) score += f[i] * RANK[i]
          const place = code ? places + id : id
          if ((seen.get(place) ?? -Infinity) >= score) continue
          seen.set(place, score)
          if (top.length === keep && score <= top[keep - 1].score) continue
          const old = top.findIndex((c) => c.place === place)
          if (old >= 0) top.splice(old, 1)
          let to = top.length
          while (to && top[to - 1].score < score) to--
          top.splice(to, 0, { place, score, lat: header.lat + y * 0.01, lng: ((header.lng + x * step + 540) % 360) - 180, features: f.slice(), sure: [], known: m.mask | byArea | byNear, mask: m.mask })
          if (top.length > keep) top.pop()
        }
      }
      // How far ahead of the best answer that lies elsewhere.
      for (const c of top) {
        const rival = top.find((o) => o !== c && Math.abs(o.lat - c.lat) + Math.abs(o.lng - c.lng) * 0.7 > 0.3)
        const lead = Math.max(-3, Math.min(3, rival ? c.score - rival.score : 3))
        const covered = Math.min(1, c.features[0] + c.features[1] + c.features[2])
        c.sure = [covered, covered === 1 || covered > 0.999 ? 1 : 0, lead, Math.min(1, total / 20), c.features[4], c.features[9], c.features[10], c.features[3], c.features[8], c.features[0]]
      }
      return top
    }
  }

  function regionOf(place: number) {
    let region = place < areas ? place : areaOf(place)
    while (region > 0 && parent[region] > 0) region = parent[region]
    return region
  }

  function describe(place: number) {
    const region = regionOf(place)
    return {
      name: written(place),
      region: region > 0 && region !== place ? written(region) : null,
      country: header.country,
      size: +(weightOf(place) / 3).toFixed(2),
    }
  }

  // Bucket areas and aliases by the first byte and, in larger packs, five bits of
  // the second. Prefix equality can be checked directly against the packed bytes.
  const otherKey = (i: number) => i < areas ? i : altKeys + i - areas
  let otherKeys: ReturnType<typeof groupBy> | undefined

  // Cache only large ranges. An ordinary keystroke can then merge their best towns with the aliases and areas.
  let popular: Map<string, { id: number; score: number }[]> | undefined
  function suggest(prefix: string, limit = 5, options: SuggestOptions = {}): SuggestHit[] {
    const query = rules.name(prefix).replace(/,/g, " ").trim()
    if (!query || !(limit > 0)) return []
    const { kinds, near } = options
    const wantTowns = !kinds || kinds.includes("town"), wantAreas = !kinds || kinds.includes("area")
    const wantCountry = !kinds || kinds.includes("country")
    const best = suggestions(limit, near)
    const lat = (id: number) => header.lat + (id >= places ? codeLats[id - places] : lats[id]) * 0.01
    const lng = (id: number) => ((header.lng + (id >= places ? codeLngs[id - places] : lngs[id]) * step + 540) % 360) - 180
    const bytes = encode(query), length = bytes.length
    const names = (key: number, into: typeof best) => {
      const ratio = length / (starts[key + 1] - starts[key])
      const bonus = 2 * ratio + (ratio === 1 ? 1 : 0) - (key >= altKeys ? 0.75 : 0) - (owners[key] < areas ? 0.4 : 0)
      const end = owners[key] + sharers(key)
      for (let id = owners[key]; id < end; id++) {
        into.add(id, weightOf(id) / 3 + bonus, lat(id), lng(id))
      }
    }
    if (wantTowns) {
      const [lo, hi] = prefixRange(query, townKeys, altKeys, keyText)
      if (hi - lo > 2000 && !near && limit <= 20) {
        popular ??= new Map()
        let top = popular.get(query)
        if (!top) {
          const bucket = suggestions(20)
          for (let k = lo; k < hi; k++) names(k, bucket)
          top = bucket.top
          popular.set(query, top)
        }
        for (const { id, score } of top) best.add(id, score, lat(id), lng(id))
      } else for (let k = lo; k < hi; k++) names(k, best)
    }
    if (wantTowns || wantAreas || wantCountry) {
      const count = areas + codeKeys - altKeys
      const width = count > 8192 ? 32 : 1
      const { starts: offsets, order } = otherKeys ??= groupBy(count, 256 * width, (i) => {
        const start = starts[otherKey(i)]
        return chars[start] * width + (chars[start + 1] & (width - 1))
      })
      const first = bytes[0] * width + (bytes[1] & (width - 1))
      const last = offsets[first + (length === 1 ? width : 1)]
      outer: for (let i = offsets[first]; i < last; i++) {
        const key = otherKey(order[i]), start = starts[key]
        if (starts[key + 1] - start < length || !(owners[key] === 0 ? wantCountry : owners[key] < areas ? wantAreas : wantTowns)) continue
        for (let j = 1; j < length; j++) if (chars[start + j] !== bytes[j]) continue outer
        names(key, best)
      }
    }
    const code = query.replaceAll(" ", "")
    if ((!kinds || kinds.includes("postcode")) && code.length >= 2) {
      if (sorted && code.length <= digits && /^\d+$/.test(code)) {
        const scale = 10 ** (digits - code.length)
        const lo = codeBelow(+code * scale - 1) + 1, hi = codeBelow((+code + 1) * scale - 1) + 1
        for (let i = lo; i < hi; i++) {
          const id = places + i
          best.add(id, 5 + code.length / digits + (code.length === digits ? 2 : 0), lat(id), lng(id))
        }
      } else if (!sorted) {
        const [lo, hi] = prefixRange(code, codeKeys, keys, keyText)
        for (let k = lo; k < hi; k++) {
          const id = places + owners[k]
          best.add(id, 5 + code.length / lengths[k] + (code.length === lengths[k] ? 2 : 0), lat(id), lng(id))
        }
      }
    }
    return best.top.map(({ id, score }) => ({
      ...describe(id >= places ? townOf(id - places) : id), lat: +lat(id).toFixed(4), lng: +lng(id).toFixed(4), score,
      kind: id === 0 ? "country" : id >= places ? "postcode" : id < areas ? "area" : "town",
      ...(id >= places && { postcode: postcode(id - places) }),
    }))
  }

  return {
    country: header.country,
    suggest,
    dispose() {
      release(parent, lats, lngs, low, high, top, areaWeights, weights, oddGap, oddText, codeTown,
        codeLats, codeLngs, sorted, chars, heads, starts, owners, next, lengths, lengthBuckets?.offsets, lengthBuckets?.order, lengthBuckets?.marks, spelling?.ids, spelling?.offsets,
        grid?.starts, grid?.order, otherKeys?.starts, otherKeys?.order)
    },
    regionAt(lat, lng) {
      const [y, x] = [(lat - header.lat) * 100, (((lng - header.lng + 540) % 360) - 180) / step]
      let [best, least] = [0, Infinity]
      for (let place = areas; place < places; place++) {
        const far = (lats[place] - y) ** 2 + (lngs[place] - x) ** 2
        if (far < least) [best, least] = [place, far]
      }
      const region = best && regionOf(best)
      return region > 0 ? written(region) : null
    },
    explain: (text, keep = 60) => search(text, keep),
    find(text, limit = 5, exactOnly = false) {
      const found: Found[] = []
      const shown: Candidate[] = []
      for (const c of search(text, limit * 4, exactOnly)) {
        if (found.length === limit) break
        // A town and the area named after it are one answer.
        if (shown.some((s) => Math.abs(s.lat - c.lat) < 0.15 && Math.abs(s.lng - c.lng) < 0.2)) continue
        shown.push(c)
        const code = c.place >= places
        const edits = c.features[10] ? 2 : c.features[9] ? 1 : 0
        const guessed = !!c.features[11]
        const evidence: MatchEvidence = { exact: !edits && !guessed, edits }
        if (code) {
          evidence.postcode = postcode(c.place - places)
          if (guessed) evidence.guessedCode = true
          if (!c.sure[0] && c.sure[3]) evidence.codeOnly = true
        } else if (c.features[24]) evidence.farCode = true
        const logit = c.sure.reduce((sum, v, i) => sum + v * SURE.weights[i], SURE.bias)
        found.push({
          ...describe(code ? townOf(c.place - places) : c.place),
          lat: +c.lat.toFixed(4),
          lng: +c.lng.toFixed(4),
          kind: code ? "postcode" : c.place < areas ? "area" : "town",
          confidence: +(1 / (1 + Math.exp(-logit))).toFixed(4),
          covered: +c.sure[0].toFixed(3),
          evidence,
        })
      }
      return found
    },
  }
}

/** Files every name under its hash. One flat function with plain local variables, because this is nearly all the work of opening a pack. */
function readNames(streams: Record<Stream, Uint8Array>, areas: number, towns: number, codes: number) {
  const { shared: townShared, altShared, altCount } = streams
  const alts = altShared.length
  // Counted first, so that nothing has to be copied to its right size later.
  let most = areas + alts + codes
  let letters = streams.areaText.length - areas + streams.altText.length - alts
  for (let i = 0; i < alts; i++) letters += altShared[i]
  for (let r = 0, p = 0, length = -1; r < towns; r++) {
    const shared = townShared[r]
    const from = p
    while (streams.text[p] !== 10) p++
    if (p > from || shared !== length) {
      length = shared + p - from
      letters += length
      most++
    }
    p++
  }
  for (let r = 0, p = 0; r < codes; r++) {
    letters += streams.code[p++] - 32
    for (; streams.code[p] !== 10; p++) letters++
    p++
  }
  const chars = new Uint8Array(letters)
  let buckets = 1024
  while (buckets * 4 < most) buckets *= 2
  const last = buckets - 1
  const Link = most <= 32768 ? Int16Array : Int32Array
  const heads = new Link(buckets).fill(-1)
  const starts = new Uint32Array(most + 1)
  const owners = Math.max(areas + towns, codes) <= 65536 ? new Uint16Array(most) : new Uint32Array(most)
  const next = new Link(most), lengths = new Uint8Array(most)
  // Hash, letters and length of the present town up to each of its bytes: the next one shares most of them.
  const hashes = new Int32Array(1024), counts = new Uint8Array(1024)
  hashes[0] = HASH
  const ends = [0, 0, 0]
  let key = 0
  let end = 0
  for (let section = 0; section < 4; section++) {
    const text = [streams.areaText, streams.text, streams.altText, streams.code][section]
    const records = [areas, towns, alts, codes][section]
    let p = 0
    let n = 0
    // For the other names: whose they are, how many are left, his main name, and the first other name of the one before.
    let place = -1
    let left = 0
    let main = ends[0]
    let first = 0
    for (let r = 0; r < records; r++) {
      let owner = r
      let from = end
      let shared = 0
      if (section === 1) {
        shared = townShared[r]
        if (r && shared === n && text[p] === 10) {
          p++
          continue
        }
        owner = areas + r
        if (r) from = starts[key - 1]
      } else if (section === 2) {
        const fresh = left === 0
        while (left === 0) left = altCount[++place]
        left--
        owner = place
        shared = altShared[r]
        if (fresh) from = starts[first]
        else if (place < areas) from = starts[place]
        else {
          while (main + 1 < ends[1] && owners[main + 1] <= place) main++
          from = starts[main]
        }
        if (fresh) first = key
      } else if (section === 3) {
        shared = text[p++] - 32
        from = starts[key - 1]
      }
      let hash = HASH
      let count = 0
      if (section === 1) {
        for (let i = 0; i < shared; i++) chars[end++] = chars[from + i]
        hash = hashes[shared]
        count = counts[shared]
      } else
        for (let i = 0; i < shared; i++) {
          const c = chars[from + i]
          chars[end++] = c
          if (c === 32) continue
          hash = Math.imul(hash ^ c, 0x01000193)
          count++
        }
      n = shared
      if (section === 1)
        for (let c = text[p++]; c !== 10; c = text[p++]) {
          chars[end++] = c
          if (c !== 32) {
            hash = Math.imul(hash ^ c, 0x01000193)
            count++
          }
          n++
          hashes[n] = hash
          counts[n] = count
        }
      else
        for (let c = text[p++]; c !== 10; c = text[p++]) {
          chars[end++] = c
          if (c === 32) continue
          hash = Math.imul(hash ^ c, 0x01000193)
          count++
        }
      const bucket = (hash ^ (hash >>> 15)) & last
      next[key] = heads[bucket]
      heads[bucket] = key
      lengths[key] = count
      owners[key] = owner
      starts[++key] = end
    }
    ends[section] = key
  }
  const [townKeys, altKeys, codeKeys] = ends
  return { chars, heads, starts, owners, next, lengths, townKeys, altKeys, codeKeys, keys: key }
}

type Unit = { text: string; start: number; end: number; part: number; digit: boolean; runsOn: boolean }
type Split = { units: Unit[]; flat: number[] }

/** Words, numbers, and single letters of the scripts that run on. `part` counts commas. */
function split(text: string, encode: (text: string, to: number[]) => number[]): Split {
  const units: Unit[] = []
  const flat: number[] = []
  let part = 0
  for (const [token] of text.matchAll(/,|[^ ,]+/g)) {
    if (token === ",") {
      part++
      continue
    }
    const mixed = /\d/.test(token)
    for (const [piece] of token.matchAll(/\p{N}+|[^\p{N}]+/gu)) {
      const digit = /^\p{N}/u.test(piece)
      const pieces = digit || !RUNS_ON.test(piece) ? [piece] : piece.match(new RegExp(`${RUNS_ON.source}|(?:(?!${RUNS_ON.source}).)+`, "gu"))!
      for (const text of pieces) {
        if (units.length === UNITS) return { units, flat }
        const runsOn = RUNS_ON.test(text)
        const start = flat.length
        encode(text, flat)
        units.push({ text, start, end: flat.length, part, digit: digit || (mixed && !runsOn && text.length < 3), runsOn })
      }
    }
  }
  return { units, flat }
}

type Labels = {
  genericAt(i: number, part: number): number
  genericBefore(i: number, part: number): number
  noise: number
  street: number
  /** Units that count for little when nothing explains them. */
  dull: number
  /** The first and the last unit that could be a name. */
  first: number
  last: number
  /** There's a street or a house number in front, so the place comes later. */
  streety: boolean
  /** Everything between two commas, without numbers and dull words. */
  parts: number[]
}

function label(units: Unit[], lists: { generic: string[][]; noise: string[][]; streetBefore: string[][]; streetAfter: string[][]; tails: string[]; digits: number }): Labels {
  const find = (list: string[][]) => {
    const at: [number, number][] = []
    for (const phrase of list) for (let i = 0; i + phrase.length <= units.length; i++) if (phrase.every((w, n) => units[i + n].text === w)) at.push([i, i + phrase.length - 1])
    return at
  }
  const range = (i: number, j: number) => {
    let mask = 0
    for (; i <= j; i++) mask |= 1 << i
    return mask
  }
  const generic = [...find(lists.generic), ...find(lists.tails.map((t) => [...t]))]
  const noise = find(lists.noise).reduce((m, [i, j]) => m | range(i, j), 0)
  let street = 0
  for (const [i, j] of find(lists.streetBefore)) {
    let end = j
    while (end + 1 < units.length && units[end + 1].part === units[i].part && !units[end + 1].digit) end++
    street |= range(i, end)
  }
  const kinds = generic.reduce((m, [i, j]) => m | range(i, j), 0)
  for (const [i, j] of find(lists.streetAfter)) {
    let start = i
    while (start > 0 && i - start < 3 && units[start - 1].part === units[i].part && !units[start - 1].digit && !(units[i].runsOn && kinds & (1 << (start - 1)))) start--
    street |= range(start, j)
  }
  // "Arturo Prat 138, Rengo": a name with a number behind it is a street, if another name follows. Postcodes aren't such numbers.
  const letters = units.map((u) => !u.digit && !u.runsOn)
  for (let i = 1; i < units.length; i++) {
    const house = /^\d+$/.test(units[i].text) && letters[i - 1] && units[i - 1].part === units[i].part && units[i].text.length <= (lists.digits ? Math.min(5, lists.digits - 1) : 3)
    if (!house || !letters.includes(true, i + 1)) continue
    let start = i - 1
    while (start > 0 && letters[start - 1] && units[start - 1].part === units[i].part) start--
    street |= range(start, i)
  }
  const dull = street | kinds | noise
  const parts: number[] = []
  let [first, last] = [0, 0]
  units.forEach((u, i) => {
    if (u.digit || dull & (1 << i)) return
    first ||= 1 << i
    last = 1 << i
    parts[u.part] = (parts[u.part] ?? 0) | (1 << i)
  })
  return {
    genericAt: (i, part) => generic.reduce((m, [from, to]) => (from === i && units[from].part === part ? m | range(from, to) : m), 0),
    genericBefore: (i, part) => generic.reduce((m, [from, to]) => (to === i && units[from].part === part && !units[i].runsOn ? m | range(from, to) : m), 0),
    noise, street, dull, first, last,
    streety: !!street || (units[0].digit && units.length > 2 && !units[1].digit),
    parts: parts.filter(Boolean),
  }
}
