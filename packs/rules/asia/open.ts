import type { MatchEvidence, Pack, SuggestOptions } from "../../engine/index.ts"
import { numbers, readStore, SECTIONS, type Header } from "./format.ts"
import { KINDS, split } from "./kinds.ts"
import { letters, openStore, type Reading, type Store } from "./read.ts"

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

// Store.post also accepts guessed numbers. Read the stored gaps to distinguish those
// from exact matches and enumerate only real codes for completion.
function postcodes(bytes: ArrayBuffer) {
  const length = new DataView(bytes).getUint32(4, true)
  const header: Header = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 8, length)))
  const section = SECTIONS.indexOf("codeGaps")
  const start = header.sections.slice(0, section).reduce((sum, n) => sum + n, 8 + length)
  const gaps = new Uint8Array(bytes, start, header.sections[section])
  function* values() {
    let code = 0
    for (const gap of numbers(gaps)) yield code += gap
  }
  return { digits: header.digits, values }
}

/** Chance that the best reading is right, fitted by try/fit.ts on tuning searches and on text that names no place here. */
const WEIGHTS = { base: -1.37, covered: 4.08, chain: 1.25, typed: 0.32, before: 0.81, after: -1.72, close: -2.06, quality: 6.19, size: 0.69, post: 1.52, street: 0.45, short: -3.85, whole: 0.65, left: 1.23 }
export function features(r: Reading, weight: number) {
  return { base: 1, covered: r.covered, chain: Math.min(r.levels, 3) - 1, typed: r.typed / 2, before: r.before, after: r.after, close: r.rivals ? 1 : Math.max(0, 1 - r.margin / 3) * 0.5, quality: r.quality - 1, size: weight - 5, post: +r.post, street: +r.street, short: Math.max(0, 1 - r.letters / 6), whole: +(r.covered > 0.95), left: Math.min(1, r.left / 20) }
}
export const confidence = (r: Reading, weight: number, w: Record<string, number> = WEIGHTS) => 1 / (1 + Math.exp(-Object.entries(features(r, weight)).reduce((sum, [k, v]) => sum + v * (w[k] ?? 0), 0)))

export function openPack(bytes: ArrayBuffer): Pack {
  return openFrom(readStore(bytes), bytes)
}

export function openFrom(store: Store, bytes?: ArrayBuffer): Pack & { readings: (text: string) => Reading[]; store: Store } {
  const { country, level, parent, lat, lng, weight } = store
  const { readings, say, km, fold } = openStore(store)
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
  // Group by initial in linear time. Keep one flat string and two integers per key,
  // and only build the requested script.
  function indexNames(latin: boolean) {
    const names: string[] = [], owners: number[] = []
    function add(key: string, id: number) {
      if (!key) return
      names.push(key)
      owners.push(id)
    }
    for (let id = 1; id < level.length; id++) {
      if (!latin) {
        for (const key of store.local(id)) add(key, id)
        continue
      }
      // Phonetic search rewrites incomplete syllables ("seo" becomes "so").
      // Complete the written romanization instead, including its stored alternatives.
      const main = store.latin(id)
      if (main) add(letters(main), id)
      if (country !== "JP") for (const name of store.local(id)) {
        const { stem } = split(name, country)
        add(say(stem.length > 1 ? stem : name), id)
      }
      for (const name of store.latins(id)) add(letters(name), id)
    }
    const { starts, order } = groupBy(names.length, latin ? 32768 : 65536, (i) => latin ? initial(names[i]) : names[i].charCodeAt(0))
    const offsets = new Uint32Array(names.length + 1)
    const sorted: string[] = []
    for (let i = 0; i < order.length; i++) {
      const key = names[order[i]]
      offsets[i + 1] = offsets[i] + key.length
      sorted.push(key)
      order[i] = owners[order[i]]
    }
    return { ids: order, offsets, starts, text: sorted.join("") }
  }
  let local: ReturnType<typeof indexNames> | undefined, latin: ReturnType<typeof indexNames> | undefined
  let codes: Uint32Array | undefined
  function evidence(r: Reading): MatchEvidence {
    const edits = r.edits ?? 0
    const result: MatchEvidence = { exact: !edits, edits }
    if (r.postcode) {
      result.postcode = r.postcode
      if (!r.covered) result.codeOnly = true
      // Unlisted Japanese codes can only be office numbers, starting at 8000.
      if (bytes && (country !== "JP" || +r.postcode % 10000 >= 8000)) {
        for (const n of codes ?? postcodes(bytes).values()) {
          if (n < +r.postcode) continue
          if (n === +r.postcode) return result
          break
        }
        result.guessedCode = true
        result.exact = false
      }
    } else if (r.farCode) result.farCode = true
    return result
  }
  return {
    country, readings, store,
    suggest(prefix, limit = 5, { near, kinds } = {}) {
      const query = fold(prefix).replace(/[^\p{L}\p{N}ー々]/gu, "")
      if (!query || !(limit > 0)) return []
      const best = suggestions(limit, near)
      if (/^\d+$/.test(query)) {
        if (!bytes || query.length < 2 || (kinds && !kinds.includes("postcode"))) return []
        const { digits, values } = postcodes(bytes)
        if (query.length > digits) return []
        const list = codes ??= Uint32Array.from(values())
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
        for (let i = index.starts[first]; i < index.starts[first + width]; i++) {
          const length = index.offsets[i + 1] - index.offsets[i]
          if (length < query.length || !index.text.startsWith(query, index.offsets[i])) continue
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
    find(text, limit = 5) {
      // Nobody writes an address longer than this, and the time grows with the length.
      const list = readings(text.slice(0, 200))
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
