// Finds places in text for countries that write names without spaces. A search is cut up by the names themselves:
// every name found in it is a possible answer, and the areas around that answer count when the search names them too.
import { GROUPS, KINDS, LATIN_KINDS, LATIN_STREET, LOCAL_NOISE, NOISE, PEOPLE_AT, SAID, STREET, split, type Group } from "./kinds.ts"
import { hangul, plain, romaji, spellings, wade } from "./sound.ts"
import type { MatchEvidence } from "../../engine/index.ts"

export type { Found } from "../../engine/index.ts"

/** Everything a pack holds, one entry a place. Parents come before their children. */
export type Store = {
  country: string
  level: Uint8Array
  parent: Int16Array | Int32Array
  lat: Float32Array
  lng: Float32Array
  /** How much a place matters, about log10 of its people. */
  weight: Float32Array
  local(id: number): string[]
  latin(id: number): string
  latins(id: number): string[]
  variants: Map<string, string>
  sounds: Map<string, string>
  /** The area a postcode is in, or -1. */
  post(code: string): number
}

type Match = { ids: number[]; others: number[]; start: number; end: number; letters: number; typed: 0 | 1 | 2; group: Group; street: boolean; short: boolean; quality: number; loose: boolean; edits?: MatchEvidence["edits"] }
/** An answer with what speaks for it. `score` ranks answers to one search. The rest is for the confidence. */
export type Reading = { id: number; score: number; covered: number; before: number; after: number; levels: number; typed: number; quality: number; post: boolean; margin: number; rivals: number; letters: number; street: boolean; left: number; edits?: MatchEvidence["edits"]; postcode?: string; farCode?: boolean }

const DIGIT = /\p{N}/u, LATIN = /[a-z]/, KANA = /[\u3041-\u3096ー]/, HAN = /\p{Script=Han}/u, HANGUL = /[\uac00-\ud7a3]/
const LONGEST_LOCAL = 14, LONGEST_LATIN = 30
/** A character says more than a letter. */
const heft = (c: string) => (HAN.test(c) || HANGUL.test(c) ? 2.5 : KANA.test(c) ? 2 : 1)
export const letters = (s: string) => (/^[\x00-\x7f]*$/.test(s) ? s.toLowerCase() : plain(s)).replace(/[^a-z]/g, "")
const RADIANS = Math.PI / 180

/** How much each sign counts. Set by try/tune.ts on tuning searches. */
export const SIGNS = {
  /** People, as log10, in searches in Latin letters and in the country's own script. */
  sizeLatin: 1.2, size: 0.35,
  /** Letters of a name count in full up to `full`, and then by this share. */
  full: 5, rest: 0.5,
  typed: 1.2, otherKind: 0.7, street: 0.25, loose: 0.6, near: 0.25, beside: 0.8, lead: 0.15, trail: 0.2, road: 3, against: 0.8, other: 2.2, first: 2, short: 3, post: 4, settlement: 0.5, after: 0.15, before: 0.4, chain: 0.5,
}

// Only for owned storage. The input and stores supplied by the tuning tools belong to the caller.
export function release(...views: (ArrayBufferView | undefined)[]) {
  for (const view of views) if (view?.byteLength && view.buffer instanceof ArrayBuffer) view.buffer.transfer?.(0)
}

// Count keys and UTF-16 units per bucket first, then write directly to their final
// positions. Keep insertion order within each bucket for ties in both search modes.
type AddKey = (key: string, id: number, bucket: number) => void
export function keyIndex(buckets: number, visit: (add: AddKey) => void) {
  const starts = new Uint32Array(buckets + 1), positions = new Uint32Array(buckets + 1)
  let wide = false
  visit((key, _, bucket) => {
    starts[bucket + 1]++
    positions[bucket + 1] += key.length
    if (!wide && /[^\x00-\xff]/.test(key)) wide = true
  })
  for (let i = 1; i <= buckets; i++) {
    starts[i] += starts[i - 1]
    positions[i] += positions[i - 1]
  }
  const count = starts[buckets], length = positions[buckets]
  const ids = new Uint32Array(count), offsets = new Uint32Array(count + 1)
  const text = wide ? new Uint16Array(length) : new Uint8Array(length)
  const cursor = starts.slice()
  visit((key, id, bucket) => {
    const i = cursor[bucket]++
    ids[i] = id
    offsets[i] = positions[bucket]
    for (let j = 0; j < key.length; j++) text[positions[bucket]++] = key.charCodeAt(j)
  })
  offsets[count] = length
  return { ids, starts, offsets, text }
}

export function openStore(store: Store, signs = SIGNS) {
  const { country, level, parent, lat, lng, weight, variants, sounds } = store
  const spell = spellings[country], kinds = KINDS[country], latinKinds = LATIN_KINDS[country]
  const street = STREET[country] ?? STREET.zh
  const cityFirst = country === "JP" || country === "TW"
  const longestKind = Math.max(...[...latinKinds.keys()].map((k) => k.length))
  const fold = (text: string) => {
    let out = ""
    for (const c of plain(text)) out += variants.get(c) ?? c
    return out.replace(/(?<=\p{Script=Han})[ゖけが](?=\p{Script=Han})/gu, "け")
  }
  function say(name: string) {
    if (country === "KR") return hangul([...name]).join("")
    let spoken = ""
    for (const c of name) spoken += sounds.get(c) ?? ""
    return spoken
  }

  /** Calls back with every key a place is found under. `short` is a name of one character said in Latin letters: it needs its kind. */
  function eachKey(id: number, tell: (key: string, latin: boolean, other: boolean, short: boolean) => void) {
    let other = false
    for (const name of store.local(id)) {
      const { stem } = split(name, country)
      if (stem.length > 1) tell(stem, false, other, false)
      if (stem.length === 1 || (stem !== name && split(stem, country).kind >= 0)) tell(name, false, other, false)
      if (country !== "JP" && (country !== "HK" || HAN.test(stem))) {
        const said = spell(say(stem))
        // 陕西 is Shaanxi, because Shanxi is 山西.
        if (said.length > 1) tell(said, true, other || (level[id] === 1 && !!store.latin(id)), stem.length === 1)
        if (stem.length === 1) tell(spell(say(name)), true, other, false)
        if (country === "TW") tell([...stem].map((c) => wade(sounds.get(c) ?? "")).join(""), true, other, false)
      }
      other = true
    }
    const latin = store.latin(id)
    other = false
    if (latin) { tell(spell(letters(latin)), true, false, false); other = true }
    for (const name of store.latins(id)) { tell(spell(letters(name)), true, other, false); other = true }
  }

  // One word per slot. A fingerprint rejects most misses, eachKey checks the full spelling.
  // Insert in place order so probing also visits homonyms in their original order.
  const idMask = 2 ** Math.ceil(Math.log2(level.length + 1)) - 1
  const hash = (key: string, latin: boolean) => { let h = latin ? 0x811c9dc5 : 0x1234567; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193); h ^= h >>> 15; return Math.imul(h, 0x2c1b3c6d) >>> 0 }
  function index(capacity: number): Uint32Array {
    const slots = new Uint32Array(capacity)
    let size = 0, id = 0
    function insert(key: string, latin: boolean) {
      if (key.length < 2 || size >= capacity) return
      const h = hash(key, latin)
      let at = h % capacity
      while (slots[at]) if (++at === capacity) at = 0
      slots[at] = (h & ~idMask) | (id + 1)
      size++
    }
    for (; id < level.length; id++) {
      eachKey(id, insert)
      if (size > capacity * 0.85) return index(capacity * 2)
    }
    return slots
  }
  // A completion-only pack never needs the exact lookup table.
  let table: Uint32Array | undefined
  type Hit = { ids: number[]; short: boolean }
  /** Places by name. Each is twice its number, plus one where it's not the place's first name. */
  function look(key: string, latin: boolean): Hit | undefined {
    const slots = table ??= index(Math.max(256, level.length * (country === "TW" ? 4 : 3)))
    const h = hash(key, latin)
    let out: Hit | undefined
    for (let i = h % slots.length; slots[i]; i = i + 1 === slots.length ? 0 : i + 1) {
      if ((slots[i] ^ h) & ~idMask) continue
      const id = (slots[i] & idMask) - 1
      if (out && out.ids.at(-1)! >> 1 === id) continue
      let found = false, first = false, short = true
      eachKey(id, (k, l, other, s) => { if (k === key && l === latin) { if (!found) first = !other; found = true; if (!s) short = false } })
      if (!found) continue
      out ??= { ids: [], short: true }
      out.ids.push(id * 2 + +!first)
      if (!short) out.short = false
    }
    return out
  }

  const km = (a: number, b: number) => Math.hypot(lat[a] - lat[b], (lng[a] - lng[b]) * Math.cos(lat[a] * RADIANS)) * 111.2

  function cut(text: string) {
    const chars: string[] = [], breaks: boolean[] = []
    let gap = true
    for (const c of fold(text)) {
      if (!/[\p{L}\p{N}ー々]/u.test(c)) { if (!/['’ʻ`ʼ]/.test(c)) gap = true; continue }
      const last = chars.at(-1)
      if (last && DIGIT.test(last) !== DIGIT.test(c)) gap = true
      chars.push(c); breaks.push(gap); gap = false
    }
    breaks.push(true)
    const said = [...chars]
    for (let i = 0; i < chars.length; ) {
      let j = i
      while (j < chars.length && KANA.test(chars[j])) j++
      if (j > i && country === "JP") romaji(chars.slice(i, j)).forEach((r, n) => { said[i + n] = r })
      i = Math.max(j, i + 1)
    }
    return { chars, breaks, said, roads: roadsOf({ chars }), posts: postcodes(fold(text)) }
  }
  type Text = ReturnType<typeof cut>

  /** What sort of area the text after a name says it is, and where that ends. */
  // Kinds a place may change between: a county becomes a city or a district, a township a town. In Japan 市, 区 and 郡 stay apart.
  const ALIKE: Group[][] = country === "JP" ? [["city", "town", "village"]] : [["region", "prefecture", "city"], ["city", "district", "county", "banner"], country === "TW" ? ["town", "village", "district"] : ["town", "village"]]
  const clashes = (typed: Group, own: Group) => !!typed && country !== "HK" && country !== "MO" && typed !== own && !ALIKE.some((s) => s.includes(typed) && s.includes(own || "village"))

  function kindAt({ chars, breaks, said }: Text, at: number, latin: boolean, group: Group): { end: number; typed: 0 | 1 | 2; group: Group } {
    if (at >= chars.length) return { end: at, typed: 0, group: "" }
    if (!latin || !LATIN.test(chars[at])) {
      const rest = chars.slice(at, at + 16).join("")
      const people = country === "CN" ? (rest.match(PEOPLE_AT)?.[0].length ?? 0) : 0
      const kind = kinds.find((k) => rest.startsWith(k.tail, people))
      if (kind) return { end: at + people + kind.tail.length, typed: !group || kind.group === group ? 2 : 1, group: kind.group }
      if (people) return { end: at + people, typed: 1, group: "" }
      for (let n = 3; n > 0 && country === "JP"; n--) {
        const said = SAID[rest.slice(0, n)]
        if (said) { const g = kinds.find((k) => k.tail === said)!.group; return { end: at + n, typed: !group || g === group ? 2 : 1, group: g } }
      }
      return { end: at, typed: 0, group: "" }
    }
    let word = "", best = { end: at, typed: 0 as 0 | 1 | 2, group: "" as Group }
    for (let i = at; i < chars.length && word.length <= longestKind; i++) {
      word += said[i]
      const groups = breaks[i + 1] ? latinKinds.get(word) : undefined
      if (groups) best = { end: i + 1, typed: !group || groups.includes(group) ? 2 : 1, group: groups.includes(group) ? group : groups[0] }
    }
    return best
  }

  const groupOf = (id: number): Group => {
    const name = store.local(id)[0]
    const kind = name ? split(name, country).kind : -1
    return kind >= 0 ? kinds[kind].group : level[id] === 0 ? "country" : ""
  }

  /** In 杨浦区人民东路105号 nothing between 区 and 路 is a place. */
  function roadsOf({ chars }: { chars: string[] }) {
    const roads: [number, number][] = []
    if (/^(CN|TW|HK|MO)$/.test(country)) for (let i = 2; i < chars.length - 1; i++) if (/[路街道巷弄]/.test(chars[i]) && /[\p{N}段]/u.test(chars[i + 1])) {
      let from = i
      while (from > 0 && i - from < 5 && HAN.test(chars[from - 1]) && !/[省市区县旗州盟镇乡村]/.test(chars[from - 1])) from--
      roads.push([i - from < 5 ? from : i - 3, i + 1])
    }
    return roads
  }
  const inRoad = ({ roads }: Text, start: number, stop: number) => roads.some(([a, b]) => start < b && stop > a && stop <= b)

  function isStreet({ chars, breaks }: Text, at: number, latin: boolean) {
    if (at >= chars.length) return false
    if (!latin || !LATIN.test(chars[at])) return street.test(chars.slice(at, at + 6).join(""))
    let word = "", i = at
    do word += chars[i++]; while (i < chars.length && !breaks[i])
    if (/^(?:north|south|east|west|middle|central)$/.test(word) && i < chars.length) { word = ""; do word += chars[i++]; while (i < chars.length && !breaks[i]) }
    return LATIN_STREET.has(word)
  }

  function matches(text: Text): Match[] {
    const { chars, breaks, said } = text
    const out: Match[] = []
    const reached = new Uint8Array(chars.length + 1)
    const found = (ids: number[], start: number, stop: number, latin: boolean, short: boolean, whole: boolean, quality = 1) => {
      // The same name is a county here and a town there, so each kind of it is matched apart.
      for (const [group, some] of Map.groupBy(ids, (n) => groupOf(n >> 1))) {
        const kind = kindAt(text, stop, latin, group)
        const end = whole && !kind.typed ? stop : kind.end
        const [own, others] = [some.map((n) => n >> 1), some.filter((n) => n & 1).map((n) => n >> 1)]
        // 青岛市南区 is 青岛 and 市南区, so a name also stands without the kind that seems to follow it.
        const clash = clashes(kind.group, group)
        for (const stopAt of new Set(clash && !whole ? [stop] : [end, stop])) {
          const typed = stopAt === stop ? (whole ? 2 : 0) : kind.typed
          let size = 0
          for (let i = start; i < stopAt; i++) size += heft(chars[i]) * (i < stop ? 1 : 0.7)
          const loose = latin && LATIN.test(chars[stopAt - 1]) && !breaks[stopAt]
          const road = inRoad(text, start, stopAt) || !typed && (isStreet(text, stopAt, latin) || (!latin && /[路街道]$/.test(chars[stopAt - 1]) && country !== "JP"))
          out.push({ ids: own, others, start, end: stopAt, letters: size, typed, group, street: road, short: short && !typed, quality: clash ? quality * 0.8 : quality, loose })
          reached[stopAt] = 1
        }
      }
    }
    for (let i = 0; i < chars.length; i++) {
      if (DIGIT.test(chars[i]) && country !== "KR") continue
      if (!LATIN.test(chars[i])) {
        let name = ""
        for (let j = i; j < Math.min(chars.length, i + LONGEST_LOCAL) && (j === i || !breaks[j]) && !LATIN.test(chars[j]); j++) {
          name += chars[j]
          const hit = name.length > 1 && look(name, false)
          if (hit) found(hit.ids, i, j + 1, false, false, split(name, country).kind >= 0 && split(name, country).stem.length === 1)
        }
      }
      if (KANA.test(chars[i]) ? country === "JP" : LATIN.test(chars[i]) && (breaks[i] || reached[i])) {
        let name = ""
        for (let j = i; j < chars.length && name.length < LONGEST_LATIN && (KANA.test(chars[j]) || LATIN.test(chars[j])); j++) {
          name += said[j]
          // に is a word before it is a name.
          if (name.length < 2 || (j === i && KANA.test(chars[j])) || (LATIN.test(chars[j]) && !breaks[j + 1] && name.length < 4)) continue
          const key = spell(name)
          const hit = key.length > 1 && look(key, true)
          if (hit) found(hit.ids, i, j + 1, true, hit.short, false)
        }
      }
    }
    return out
  }

  /** Names worth guessing at: those of areas and of towns of some size. Made for the first search that needs them. */
  function indexGuesses() {
    const index = keyIndex(2, add => {
      for (let id = 1; id < level.length; id++) if (level[id] < 4 || weight[id] > 4) {
        eachKey(id, (key, latin, other) => { if (latin && key.length > 3) add(key, id * 2 + +other, 1) })
        // Characters are compared with the kind: 横峰县 for 峰县.
        store.local(id).forEach((name, i) => add(name, id * 2 + +(i > 0), 0))
      }
    })
    const { ids, text, offsets } = index
    const masks = new Uint32Array(ids.length)
    for (let i = 0; i < ids.length; i++) {
      let mask = 0
      for (let j = offsets[i]; j < offsets[i + 1]; j++) mask |= 1 << (text[j] % 31)
      masks[i] = mask
    }
    return { ...index, masks }
  }
  let guesses: ReturnType<typeof indexGuesses> | undefined
  const maskOf = (key: string) => { let m = 0; for (let i = 0; i < key.length; i++) m |= 1 << (key.charCodeAt(i) % 31); return m }
  const bits = (n: number) => { let c = 0; while (n) { n &= n - 1; c++ } return c }

  /** Misspelt names: runs of words nothing was found for, against the names of areas and larger towns. */
  function guess(text: Text, used: Match[]): Match[] {
    const { chars, breaks, said } = text
    // Areas the search names. Inside one of them a poor match is good enough.
    const named = new Set(used.filter((m) => m.letters > 3).flatMap((m) => m.ids.filter((id) => level[id] === 1 || level[id] === 2)))
    const inside = (id: number) => { for (let up = parent[id]; up > 0; up = parent[up]) if (named.has(up)) return true; return false }
    const free = (a: number, b: number) => used.every((u) => u.end <= a || u.start >= b)
    const out: Match[] = []
    for (let i = 0; i < chars.length; i++) {
      const latin = LATIN.test(said[i]?.[0] ?? "")
      if (DIGIT.test(chars[i]) || (latin && !breaks[i] && !KANA.test(chars[i]))) continue
      let name = "", words = 0
      for (let j = i; j < chars.length && name.length < 20; j++) {
        if (DIGIT.test(chars[j]) || latin !== LATIN.test(said[j]?.[0] ?? "a")) break
        name += said[j]
        if (latin && !breaks[j + 1] && !KANA.test(chars[j])) continue
        if (latin && ++words > 3 && !KANA.test(chars[j])) break
        if (name.length < (latin ? 4 : 2) || !free(i, j + 1) || (latin && (latinKinds.has(name) || NOISE.has(name) || LATIN_STREET.has(name))) || inRoad(text, i, j + 1) || isStreet(text, j + 1, latin)) continue
        const key = latin ? spell(name) : name, mask = maskOf(key)
        const index = guesses ??= indexGuesses()
        const { starts, offsets, masks } = index
        // Only group spellings that survived both the mask and edit distance tests.
        const hits = new Map<string, { key: string; ids: number[]; off: number }>()
        for (let k = starts[+latin]; k < starts[+latin + 1]; k++) {
          const length = offsets[k + 1] - offsets[k]
          const most = latin && length > 7 ? 2 : 1
          if (Math.abs(length - key.length) > most || bits(masks[k] ^ mask) > most * 2) continue
          const word = String.fromCharCode(...index.text.subarray(offsets[k], offsets[k + 1]))
          const id = index.ids[k], hit = hits.get(word)
          if (hit) {
            if (hit.ids.at(-1)! >> 1 !== id >> 1) hit.ids.push(id)
            continue
          }
          const off = distance(word, key, most)
          if (off && off <= most) hits.set(word, { key: word, ids: [id], off })
        }
        for (const g of hits.values()) {
          const { off } = g
          if (latin) { record(text, out, g.ids, i, j + 1, off === 1 ? 1 : 2, 1 - 0.2 * off - (g.key.length < 6 ? 0.1 : 0)); continue }
          // 朱寨镇 and 水寨镇 differ in one character and are two places, so small places need three that agree.
          const wide = split(g.key, country).stem.length > 3
          const close = g.ids.filter((n) => inside(n >> 1) && (wide || level[n >> 1] < 4)), ids = close.length ? close : g.key.length > 3 || (g.key.length > 2 && key.length > 2) ? g.ids : []
          if (ids.length) out.push({ ids: ids.map((n) => n >> 1), others: ids.filter((n) => n & 1).map((n) => n >> 1), start: i, end: j + 1, letters: key.length * 2.3, typed: 2, group: "", street: false, short: false, quality: close.length ? 0.6 : 0.5, loose: false, edits: 1 })
        }
      }
    }
    return out
  }
  function record({ chars, breaks }: Text, out: Match[], ids: number[], start: number, stop: number, edits: 1 | 2, quality: number) {
    const text = { chars, breaks, said: chars, roads: [], posts: [] }
    for (const [group, some] of Map.groupBy(ids, (n) => groupOf(n >> 1))) {
      const kind = kindAt(text, stop, true, group)
      let size = 0
      for (let i = start; i < kind.end; i++) size += heft(chars[i]) * (i < stop ? 1 : 0.7)
      out.push({ ids: some.map((n) => n >> 1), others: some.filter((n) => n & 1).map((n) => n >> 1), start, end: kind.end, letters: size, typed: kind.typed, group, street: false, short: false, quality, loose: false, edits })
    }
  }

  /** How far a named area may be from an answer that isn't filed under it: borders move and towns change hands. */
  const REACH = country === "CN" ? [0, 0, 120, 35, 10, 0] : country === "HK" || country === "MO" ? [0, 8, 60, 60, 60, 60] : [0, 0, 10, 10, 5, 0]

  /** The plain name of a city of 200,000 people or more: Nara and 京都 need no more to be sure. */
  const isCity = (m: Match) => m.letters > 3 && !m.street && !m.loose && m.quality === 1 && m.ids.some((id) => weight[id] > 5.3 && level[id] > 0 && !m.others.includes(id))

  const prefecture = (id: number) => { while (level[id] > 2) id = parent[id]; return level[id] === 2 ? id : -1 }

  function weigh(text: Text, all: Match[]): Reading[] {
    const { chars, breaks, posts } = text
    const total = chars.length
    /** Letters that say something about the place: not numbers, and not words such as "road" or "room". */
    const worth: number[] = chars.map((c) => (DIGIT.test(c) ? 0 : heft(c)))
    for (let i = 0; i < total; i++) if (breaks[i] && LATIN.test(chars[i])) {
      let j = i, word = ""
      do word += chars[j++]; while (j < total && !breaks[j])
      if (NOISE.has(word) || LATIN_STREET.has(word)) for (let k = i; k < j; k++) worth[k] = 0
      else if (latinKinds.has(word)) for (let k = i; k < j; k++) worth[k] = 0.3
    }
    for (const m of chars.join("").matchAll(LOCAL_NOISE)) worth.fill(0, m.index, m.index + m[0].length)
    const content = worth.reduce((a, b) => a + b, 0) || 1
    const spans = new Map<number, Match[]>()
    for (const m of all) for (const id of m.ids) spans.get(id)?.push(m) ?? spans.set(id, [m])
    const areas = all.filter((m) => m.ids.some((id) => level[id] > 1 && level[id] < 5))
    const latinText = chars.filter((c) => LATIN.test(c)).length > total / 3
    // Areas the search surely names: with their kind, or below another area it names.
    const sure = areas.filter((m) => m.quality === 1 && m.letters > 3 && !m.street && (latinText && isCity(m) || m.ids.some((id) => level[id] < 4 && (m.typed === 2 || spans.get(parent[id])?.some((o) => o.end <= m.start || o.start >= m.end)))))
    const best = new Map<number, Reading>()
    const free = (used: Match[], m: Match) => used.every((u) => u.end <= m.start || u.start >= m.end)
    const value = (m: Match) => (Math.min(m.letters, signs.full) + Math.max(0, m.letters - signs.full) * signs.rest) * m.quality * (m.street ? signs.street : 1) * (m.loose ? signs.loose : 1) + (m.typed === 2 ? signs.typed : m.typed ? signs.otherKind : 0)
    areas.sort((a, b) => value(b) - value(a))
    for (const m of all) for (const id of m.ids) {
      if (id === 0 && all.length > 1 && all.some((o) => o !== m && o.ids[0] !== 0 && free([m], o))) continue
      const used = [m]
      let score = value(m), levels = 1
      // The best spans first: in "Mizukami, Kumamoto" the county of Kuma mustn't take the start of Kumamoto.
      const above: [Match, number][] = []
      for (let up = parent[id]; up >= 0; up = parent[up]) for (const o of spans.get(up) ?? []) above.push([o, up])
      const taken = new Set<number>()
      for (const [o, up] of above.sort((a, b) => value(b[0]) - value(a[0]))) if (!taken.has(up) && free(used, o)) { taken.add(up); used.push(o); score += value(o); if (up) { levels++; score += signs.chain } }
      // 云南曲靖罗平: an area above it that GeoNames files elsewhere still speaks for it when it's near.
      for (const o of areas) if (free(used, o)) {
        const near = o.ids.filter((a) => level[a] < Math.max(level[id], 3) && km(a, id) < (country === "CN" && level[a] === 3 && prefecture(a) === prefecture(id) ? 80 : REACH[level[a]]))
        if (near.length) { used.push(o); score += value(o) * (m.quality > 0.7 && near.some((a) => prefecture(a) === prefecture(id)) ? signs.beside : signs.near); levels++ }
      }
      // 広島県呉市…本町 isn't the 本町 in another city of 広島県.
      if (level[id] > 2 || latinText) for (const o of sure) if (free(used, o) && value(o) > value(m) * 0.5) score -= value(o) * signs.against
      if (m.others.includes(id)) score -= signs.other
      // Cities share their name with a wider area, and the bare name is the city's.
      if (cityFirst && !m.typed && m.group !== "city" && (level[id] === 1 || m.group === "county")) score -= signs.first
      if (m.street) score -= signs.road
      if (m.short && levels < 2) score -= signs.short
      const nearby = posts.find((p) => p.id === id || km(p.id, id) < 40)
      const post = !!nearby
      if (post) score += signs.post
      const covered = new Uint8Array(total)
      for (const u of used) covered.fill(1, u.start, u.end)
      let sum = 0, before = 0, after = 0
      const first = Math.min(...used.map((u) => u.start)), last = Math.max(...used.map((u) => u.end))
      for (let i = 0; i < total; i++) { if (covered[i]) sum += worth[i]; else if (i < first) before += worth[i]; else if (i >= last) after += worth[i] }
      score += weight[id] * (latinText ? signs.sizeLatin : signs.size) - (level[id] === 5 ? signs.settlement : 0) - (latinText ? after * signs.after + before * signs.lead : before * signs.before + after * signs.trail)
      const reading: Reading = { id, score, covered: Math.min(1, sum / content), before: before / content, after: after / content, levels, typed: m.typed, quality: Math.min(...used.map((u) => u.quality)), post, margin: 0, rivals: 0, letters: m.letters, street: m.street, left: content - sum }
      if (m.edits) reading.edits = m.edits
      if (post && reading.covered < 0.2) reading.postcode = nearby.code
      if (posts.length && km(posts.at(-1)!.id, id) > 25) reading.farCode = true
      if (!(best.get(id)?.score! >= score)) best.set(id, reading)
    }
    if (!best.size || Math.max(...[...best.values()].map((r) => r.covered)) < 0.3) for (const { id, code } of posts) if (!best.has(id)) best.set(id, { id, score: 4 + weight[id] * 0.35, covered: content > 1 ? 0 : 1, before: 0, after: 0, levels: 1, typed: 0, quality: 1, post: true, postcode: code, margin: 0, rivals: 0, letters: 5, street: false, left: content > 1 ? content : 0 })
    const order = [...best.values()].sort((a, b) => b.score - a.score)
    const [top] = order
    if (top) {
      const rival = order.find((r) => km(r.id, top.id) > 25)
      top.margin = rival ? top.score - rival.score : 9
      top.rivals = order.filter((r) => r.score > top.score - 0.7 && km(r.id, top.id) > 25).length
    }
    return order
  }

  /** Only whole numbers: 090-1234 inside a phone number is no postcode. */
  function postcodes(text: string) {
    const pattern = country === "JP" ? /(?<![\d+][-‐‑–−ー]?)\d{3}[-‐‑–−ー]?\d{4}(?![-‐‑–−ー]?\d)/g : /(?<![\d+][-‐‑–−]?)\d{5,6}(?![-‐‑–−]?\d)/g
    return [...text.matchAll(pattern)].map(([raw]) => {
      const code = raw.replace(/\D/g, "")
      return { id: store.post(code), code }
    }).filter((p) => p.id >= 0)
  }

  function readings(text: string, exactOnly = false) {
    const t = cut(text), all = matches(t), first = weigh(t, all)
    if (exactOnly || (first[0]?.covered > 0.95 && !first[0].street)) return first
    // What the best answer leaves over may be misspelt.
    const kept = all.filter((m) => !m.street && !m.loose && (m.typed === 2 || m.letters > 5 || isCity(m)) && m.ids.some((id) => level[id] < 4 || weight[id] > 4))
    const more = guess(t, kept)
    return more.length ? weigh(t, [...all, ...more]) : first
  }
  function dispose() {
    release(table)
    if (guesses) release(...Object.values(guesses))
  }
  return { readings, cut, matches, store, groupOf, say, km, fold, dispose }
}

/** Letters to add, drop, change or swap to get from one to the other. Gives up above `most`. */
export function distance(a: string, b: string, most: number): number {
  let [older, old, now] = [new Uint8Array(b.length + 1), Uint8Array.from({ length: b.length + 1 }, (_, i) => i), new Uint8Array(b.length + 1)]
  for (let i = 1; i <= a.length; i++) {
    now[0] = i
    let least = i
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1]
      let d = Math.min(old[j - 1] + +!same, old[j] + 1, now[j - 1] + 1)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, older[j - 2] + 1)
      now[j] = d
      if (d < least) least = d
    }
    if (least > most) return least
    ;[older, old, now] = [old, now, older]
  }
  return old[b.length]
}
