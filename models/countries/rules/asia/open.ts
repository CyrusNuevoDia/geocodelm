import type { MatchEvidence, Pack, SuggestOptions } from "../../engine/index.ts"
import { COMMON, numbers, SECTIONS, type Header } from "./format.ts"
import { KINDS, split } from "./kinds.ts"
import { keyIndex, letters, openStore, release, type Reading, type Store } from "./read.ts"

export type { Pack } from "../../engine/index.ts"

/** Shared by both readers. Only resolve display names for the winners. */
export function suggestions(limit: number, near?: SuggestOptions["near"]) {
  const top: { id: number; score: number; postcode?: string }[] = []
  const narrow = near ? Math.cos(near.lat * Math.PI / 180) : 1
  function add(id: number, score: number, lat: number, lng: number, postcode?: string) {
    if (near) {
      const dx = Math.abs(near.lng - lng)
      const km = 111.2 * Math.hypot(near.lat - lat, Math.min(dx, 360 - dx) * narrow)
      score += 3 / (1 + km / 50)
    }
    if (top.length >= limit && score <= top[top.length - 1].score) return
    const old = top.findIndex((hit) => hit.id === id && hit.postcode === postcode)
    if (old >= 0) {
      if (top[old].score >= score) return
      top.splice(old, 1)
    }
    let at = top.length
    while (at && top[at - 1].score < score) at--
    top.splice(at, 0, { id, score, postcode })
    if (top.length > limit) top.pop()
  }
  return { top, add }
}

/** Counting sort into contiguous buckets, with one integer per entry. */
export function groupBy(count: number, buckets: number, bucket: (i: number) => number) {
  const starts = new Uint32Array(buckets + 1), order = new Uint32Array(count)
  for (let i = 0; i < count; i++) starts[bucket(i)]++
  for (let i = 1; i <= buckets; i++) starts[i] += starts[i - 1]
  for (let i = count - 1; i >= 0; i--) order[--starts[bucket(i)]] = i
  return { starts, order }
}

export function prefixRange(prefix: string, from: number, to: number, key: (index: number) => string) {
  function lower(bound: string) {
    let lo = from, hi = to
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (key(mid) < bound) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  return [lower(prefix), lower(prefix + "\uffff")]
}

// Index every eighth record. A sequential scan visits each byte once, and a random
// lookup skips at most seven short records. Keep only the three encoded name streams.
function names(chars: string[], text: Uint8Array, wide: Uint8Array, latin: Uint8Array, count: number) {
  const blocks = new Uint32Array(Math.ceil(count / 8) * 3)
  let t = 0, w = 0, l = 0
  function skip() {
    while (text[t]) if (text[t++] >= COMMON) w++
    t++
  }
  for (let id = 0; id < count; id++) {
    if (!(id & 7)) {
      const at = (id >> 3) * 3
      blocks[at] = t
      blocks[at + 1] = w
      blocks[at + 2] = l
    }
    skip()
    l = latin.indexOf(10, l) + 1
  }
  let next = count, last = -1, line: string[] = []
  function local(id: number) {
    if (id !== next) {
      const at = (id >> 3) * 3
      t = blocks[at]
      w = blocks[at + 1]
      for (let i = id & 7; i; i--) skip()
    }
    next = id + 1
    const out: string[] = []
    let name = ""
    for (let c = text[t++]; c; c = text[t++]) {
      if (c === 1) { out.push(name); name = "" }
      else name += chars[c < COMMON ? c - 2 : COMMON - 2 + (c - COMMON) * 256 + wide[w++]]
    }
    if (name) out.push(name)
    return out
  }
  const decoder = new TextDecoder()
  function roman(id: number) {
    if (id === last) return line
    if (id !== last + 1 || !id) {
      l = blocks[(id >> 3) * 3 + 2]
      for (let i = id & 7; i; i--) l = latin.indexOf(10, l) + 1
    }
    last = id
    const start = l
    l = latin.indexOf(10, start) + 1
    return line = l === start + 1 ? [""] : decoder.decode(latin.subarray(start, l - 1)).split("\t")
  }
  return { local, latin: (id: number) => roman(id)[0], latins: (id: number) => roman(id).slice(1),
    buffers: [text, wide, latin, blocks] }
}

function postal(header: Header, gaps: Uint8Array, areas: Uint8Array) {
  const { digits, country } = header
  const codes = new Uint32Array(header.codes), owners = new Uint16Array(header.codes)
  let i = 0, value = 0
  for (const n of numbers(gaps)) codes[i++] = value += n
  i = value = 0
  for (const n of numbers(areas)) owners[i++] = value += n
  function lower(n: number) {
    let lo = 0, hi = codes.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (codes[mid] < n) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  function post(code: string) {
    if (code.length !== digits || !codes.length) return -1
    const n = +code, at = lower(n)
    if (codes[at] === n) return owners[at]
    if (country === "JP" && n % 10000 < 8000) return -1
    for (const length of digits === 6 ? [4, 3] : [3]) {
      const prefix = code.slice(0, length)
      const matches = (i: number) => i >= 0 && i < codes.length && String(codes[i]).padStart(digits, "0").startsWith(prefix)
      if (matches(at - 1) && (!matches(at) || n - codes[at - 1] <= codes[at] - n)) return owners[at - 1]
      if (matches(at)) return owners[at]
    }
    return -1
  }
  return { digits, codes, owners, lower, post }
}

// The builder's readStore keeps the input and three full offset tables. Decode the
// runtime store separately so no view into the original download escapes this frame.
function unpack(bytes: ArrayBuffer) {
  const view = new DataView(bytes), utf8 = new TextDecoder()
  if (view.getUint32(0) !== 0x41534941) throw new Error("not a pack for East Asia")
  const length = view.getUint32(4, true)
  const header: Header = JSON.parse(utf8.decode(new Uint8Array(bytes, 8, length)))
  const { areas, towns, levels, country, step } = header, count = areas + towns
  let at = 8 + length
  const part = {} as Record<typeof SECTIONS[number], Uint8Array>
  for (const [i, section] of SECTIONS.entries()) {
    part[section] = new Uint8Array(bytes, at, header.sections[i])
    at += header.sections[i]
  }
  const level = new Uint8Array(count).fill(5)
  levels.forEach((from, i) => level.fill(i, from, levels[i + 1] ?? areas))
  const parent = (areas <= 32768 ? new Int16Array(count) : new Int32Array(count)).fill(-1)
  let id = 1
  for (const n of numbers(part.parents)) {
    parent[id] = (id > 1 && level[id] === level[id - 1] ? parent[id - 1] : 0) + n
    id++
  }
  let above = 0
  for (const n of numbers(part.children)) { parent.fill(above++, id, id + n); id += n }
  function coordinates(first: Uint8Array, rest: Uint8Array) {
    const out = new Float32Array(count)
    function fill(list: Uint8Array, i: number, scale: number) {
      for (const n of numbers(list)) {
        const base = parent[i] >= 0 ? Math.round(out[parent[i]] / scale) : 0
        out[i++] = (base + n) * scale
      }
    }
    fill(first, 0, step[0])
    fill(rest, areas, step[1])
    return out
  }
  const weight = new Float32Array(count).fill(3)
  part.weights.forEach((w, i) => { weight[i] = w / 20 })
  part.townWeights.forEach((w, i) => { weight[areas + i] = w / 20 })
  const variants = new Map<string, string>(), sounds = new Map<string, string>()
  const pairs = [...utf8.decode(part.variants)]
  for (let i = 0; i < pairs.length; i += 2) variants.set(pairs[i], pairs[i + 1])
  for (const line of utf8.decode(part.sounds).split("\n")) {
    const said = line.match(/^[a-z]*/)![0]
    for (const c of line.slice(said.length)) sounds.set(c, said)
  }
  const posts = postal(header, part.codeGaps, part.codeAreas)
  const { buffers, ...labels } = names([...utf8.decode(part.chars)], part.text.slice(), part.wide.slice(), part.latin.slice(), count)
  const store: Store = {
    country, level, parent, weight, sounds, variants, post: posts.post,
    lat: coordinates(part.lats, part.townLats), lng: coordinates(part.lngs, part.townLngs),
    ...labels,
  }
  return { store, posts, buffers }
}

/** Chance that the best reading is right, fitted by try/fit.ts on tuning searches and on text that names no place here. */
const WEIGHTS = { base: -1.37, covered: 4.08, chain: 1.25, typed: 0.32, before: 0.81, after: -1.72, close: -2.06, quality: 6.19, size: 0.69, post: 1.52, street: 0.45, short: -3.85, whole: 0.65, left: 1.23 }
export function features(r: Reading, weight: number) {
  return { base: 1, covered: r.covered, chain: Math.min(r.levels, 3) - 1, typed: r.typed / 2, before: r.before, after: r.after, close: r.rivals ? 1 : Math.max(0, 1 - r.margin / 3) * 0.5, quality: r.quality - 1, size: weight - 5, post: +r.post, street: +r.street, short: Math.max(0, 1 - r.letters / 6), whole: +(r.covered > 0.95), left: Math.min(1, r.left / 20) }
}
export const confidence = (r: Reading, weight: number, w: Record<string, number> = WEIGHTS) => 1 / (1 + Math.exp(-Object.entries(features(r, weight)).reduce((sum, [k, v]) => sum + v * (w[k] ?? 0), 0)))

export function openPack(bytes: ArrayBuffer): Pack {
  const { store, posts, buffers } = unpack(bytes)
  return openFrom(store, { ...posts, buffers })
}

type Postcodes = ReturnType<typeof postal> & { buffers: ArrayBufferView[] }

export function openFrom(store: Store, posts?: Postcodes): Pack & { readings: (text: string) => Reading[]; store: Store } {
  const { country, level, parent, lat, lng, weight } = store
  const { readings, say, km, fold, dispose } = openStore(store)
  const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase())
  function nameOf(id: number) {
    const [first] = store.local(id)
    const { stem, kind } = first ? split(first, country) : { stem: "", kind: -1 }
    const shown = kind >= 0 && level[id] < 5 ? KINDS[country][kind].shown : ""
    return (store.latin(id) || capital(say(stem.length > 1 ? stem : first ?? ""))) + (stem.length > 1 || store.latin(id) ? shown : "")
  }
  function regionOf(id: number) {
    while (level[id] > 1) id = parent[id]
    return level[id] === 1 ? nameOf(id) : null
  }
  function describe(id: number) {
    return { name: nameOf(id), region: regionOf(id), country, lat: +lat[id].toFixed(4), lng: +lng[id].toFixed(4), size: +weight[id].toFixed(2) }
  }
  const kindOf = (id: number) => level[id] < 5 ? "area" : "town"

  // Three Latin letters fit in 15 bits. Shorter prefixes span consecutive buckets.
  const initial = (s: string) => ((s.charCodeAt(0) & 31) << 10) | ((s.charCodeAt(1) & 31) << 5) | (s.charCodeAt(2) & 31)
  function indexNames(latin: boolean) {
    return keyIndex(latin ? 32768 : 65536, put => {
      function add(key: string, id: number) {
        if (key) put(key, id, latin ? initial(key) : key.charCodeAt(0))
      }
      for (let id = 1; id < level.length; id++) {
        if (!latin) {
          for (const key of store.local(id)) add(key, id)
          continue
        }
        // Complete the written romanization before phonetic search changes it.
        const main = store.latin(id)
        if (main) add(letters(main), id)
        if (country !== "JP") for (const name of store.local(id)) {
          const { stem } = split(name, country)
          add(say(stem.length > 1 ? stem : name), id)
        }
        for (const name of store.latins(id)) add(letters(name), id)
      }
    })
  }
  let local: ReturnType<typeof indexNames> | undefined, latin: ReturnType<typeof indexNames> | undefined
  function evidence(r: Reading): MatchEvidence {
    const edits = r.edits ?? 0
    const result: MatchEvidence = { exact: !edits, edits }
    if (r.postcode) {
      result.postcode = r.postcode
      if (!r.covered) result.codeOnly = true
      // Unlisted Japanese codes can only be office numbers, starting at 8000.
      if (posts && (country !== "JP" || +r.postcode % 10000 >= 8000)) {
        if (posts.codes[posts.lower(+r.postcode)] === +r.postcode) return result
        result.guessedCode = true
        result.exact = false
      }
    } else if (r.farCode) result.farCode = true
    return result
  }
  return {
    country, readings, store,
    dispose() {
      dispose()
      if (posts) release(...posts.buffers, level, parent, weight, lat, lng, posts.codes, posts.owners)
      if (local) release(...Object.values(local))
      if (latin) release(...Object.values(latin))
    },
    suggest(prefix, limit = 5, { near, kinds } = {}) {
      const query = fold(prefix).replace(/[^\p{L}\p{N}ー々]/gu, "")
      if (!query || !(limit > 0)) return []
      const best = suggestions(limit, near)
      if (/^\d+$/.test(query)) {
        if (!posts || query.length < 2 || (kinds && !kinds.includes("postcode"))) return []
        const { digits, codes: list } = posts
        if (query.length > digits) return []
        const [lo, hi] = prefixRange(query, 0, list.length, (i) => String(list[i]).padStart(digits, "0"))
        for (let i = lo; i < hi; i++) {
          const code = String(list[i]).padStart(digits, "0")
          const id = store.post(code)
          best.add(id, weight[id] + query.length / digits + (query.length === digits ? 2 : 0), lat[id], lng[id], code)
        }
      } else {
        if (kinds && !kinds.includes("area") && !kinds.includes("town")) return []
        const roman = /^[a-z]+$/.test(query)
        const index = roman ? (latin ??= indexNames(true)) : (local ??= indexNames(false))
        const first = roman ? initial(query) : query.charCodeAt(0)
        const width = roman && query.length < 3 ? 32 ** (3 - query.length) : 1
        outer: for (let i = index.starts[first]; i < index.starts[first + width]; i++) {
          const length = index.offsets[i + 1] - index.offsets[i]
          if (length < query.length) continue
          for (let j = 0; j < query.length; j++) if (index.text[index.offsets[i] + j] !== query.charCodeAt(j)) continue outer
          const id = index.ids[i]
          if (kinds && !kinds.includes(kindOf(id))) continue
          const ratio = query.length / length
          best.add(id, weight[id] + ratio + (ratio === 1 ? 0.5 : 0), lat[id], lng[id])
        }
      }
      return best.top.map(({ id, score, postcode }) => ({
        ...describe(id), score, kind: postcode ? "postcode" : kindOf(id), ...(postcode && { postcode }),
      }))
    },
    regionAt(y, x) {
      const narrow = Math.cos((y * Math.PI) / 180)
      let [best, least] = [0, Infinity]
      for (let id = 1; id < level.length; id++) {
        const far = level[id] < 3 ? Infinity : (lat[id] - y) ** 2 + ((lng[id] - x) * narrow) ** 2
        if (far < least) [best, least] = [id, far]
      }
      return regionOf(best)
    },
    find(text, limit = 5, exactOnly = false) {
      // Nobody writes an address longer than this, and the time grows with the length.
      const candidates = readings(text.slice(0, 200), exactOnly)
      const list = exactOnly ? candidates.filter((r) => evidence(r).exact) : candidates
      if (!list.length) return []
      const kept: Reading[] = []
      for (const r of list) {
        if (kept.length >= limit) break
        // A town and the area named after it are one answer.
        if (!kept.some((k) => km(k.id, r.id) < 10)) kept.push(r)
      }
      // A number beside words that name no place here may be anything.
      const sure = Math.min(confidence(list[0], weight[list[0].id]), list[0].post && !list[0].covered ? 0.3 : 1)
      const share = kept.map((r) => Math.exp((r.score - list[0].score) * 1.2)), all = share.reduce((a, b) => a + b, 0)
      return kept.map((r, i) => {
        return {
          ...describe(r.id), kind: r.post && r.covered < 0.2 ? "postcode" : kindOf(r.id),
          confidence: +(i ? Math.min(sure, 1 - sure) * share[i] / all : sure).toFixed(3), covered: +r.covered.toFixed(3), evidence: evidence(r),
        }
      })
    },
  }
}
