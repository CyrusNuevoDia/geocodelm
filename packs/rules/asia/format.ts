// The file of a pack: "ASIA", the length of a JSON header, the header, then one stretch of bytes after another.
// Like goes with like, because brotli packs that best. No sizes are stored that can be counted.
import type { Store } from "./read.ts"

/** Areas come first, sorted by level and then by the area above them. Settlements follow, sorted by theirs. */
export type Header = { country: string; areas: number; towns: number; step: [areas: number, towns: number]; levels: number[]; codes: number; digits: number; sections: number[] }
export const SECTIONS = ["variants", "sounds", "chars", "text", "wide", "latin", "parents", "children", "lats", "lngs", "townLats", "townLngs", "weights", "townWeights", "codeGaps", "codeAreas"] as const

/** Numbers of any size, small ones in one byte, for lists that are mostly small. Negative ones take turns with positive ones. */
export function* numbers(bytes: Uint8Array): Generator<number> {
  for (let i = 0; i < bytes.length; ) {
    let n = 0, shift = 1, b = 0
    do { b = bytes[i++]; n += (b & 127) * shift; shift *= 128 } while (b > 127)
    yield n % 2 ? -(n + 1) / 2 : n / 2
  }
}
export function pack(values: Iterable<number>): Uint8Array {
  const out: number[] = []
  for (const v of values) {
    let n = v < 0 ? -v * 2 - 1 : v * 2
    while (n > 127) { out.push((n % 128) + 128); n = Math.floor(n / 128) }
    out.push(n)
  }
  return Uint8Array.from(out)
}

/** Characters by how common they are: the first 200 take one byte, the rest a page in the text and a second byte in `wide`. */
export const COMMON = 200

export function readStore(bytes: ArrayBuffer): Store {
  const all = new Uint8Array(bytes), utf8 = new TextDecoder()
  if (utf8.decode(all.subarray(0, 4)) !== "ASIA") throw new Error("not a pack for East Asia")
  const length = new DataView(bytes).getUint32(4, true)
  const header: Header = JSON.parse(utf8.decode(all.subarray(8, 8 + length)))
  let at = 8 + length
  const part = Object.fromEntries(SECTIONS.map((name, i) => [name, all.subarray(at, (at += header.sections[i]))])) as Record<(typeof SECTIONS)[number], Uint8Array>
  const { country, areas, towns } = header, count = areas + towns
  const level = new Uint8Array(count).fill(5), parent = new Int32Array(count).fill(-1)
  header.levels.forEach((from, l) => level.fill(l, from, header.levels[l + 1] ?? areas))
  let id = 1
  for (const n of numbers(part.parents)) { parent[id] = (id > 1 && level[id] === level[id - 1] ? parent[id - 1] : 0) + n; id++ }
  let above = 0
  for (const n of numbers(part.children)) { parent.fill(above++, id, id + n); id += n }
  const lat = new Float32Array(count), lng = new Float32Array(count)
  const place = (into: Float32Array, list: Uint8Array, from: number, step: number) => {
    let i = from
    for (const n of numbers(list)) { const base = parent[i] >= 0 ? Math.round(into[parent[i]] / step) : 0; into[i++] = (base + n) * step }
  }
  place(lat, part.lats, 0, header.step[0]); place(lng, part.lngs, 0, header.step[0])
  place(lat, part.townLats, areas, header.step[1]); place(lng, part.townLngs, areas, header.step[1])
  const weight = new Float32Array(count).fill(3)
  part.weights.forEach((w, i) => { weight[i] = w / 20 })
  part.townWeights.forEach((w, i) => { weight[areas + i] = w / 20 })

  // Names in the country's own script: characters by number. 0 ends a place and 1 parts two names of one.
  const chars = [...utf8.decode(part.chars)]
  const text = part.text, from = new Uint32Array(count + 1), wideFrom = new Uint32Array(count + 1)
  { let i = 0, w = 0; for (let p = 0; p < count; p++) { from[p] = i; wideFrom[p] = w; while (text[i]) { if (text[i] >= COMMON) w++; i++ } i++ } }
  const local = (p: number) => {
    let i = from[p], w = wideFrom[p], name = ""
    if (!text[i]) return []
    const out: string[] = []
    for (; text[i]; i++) if (text[i] === 1) { out.push(name); name = "" } else name += chars[text[i] < COMMON ? text[i] - 2 : COMMON - 2 + (text[i] - COMMON) * 256 + part.wide[w++]]
    out.push(name)
    return out
  }
  // Latin names: a line a place, tabs between names, and nothing where the characters say it.
  const latinText = utf8.decode(part.latin), latinFrom = new Uint32Array(count + 1)
  { let i = 0; for (let p = 0; p < count; p++) { latinFrom[p] = i; i = latinText.indexOf("\n", i) + 1 } latinFrom[count] = latinText.length }
  const latins = (p: number) => latinText.slice(latinFrom[p], latinFrom[p + 1] - 1).split("\t")

  const pairs = [...utf8.decode(part.variants)]
  const sounds = new Map<string, string>()
  for (const line of utf8.decode(part.sounds).split("\n")) { const [, said, list] = line.match(/^([a-z]*)(.*)$/su)!; for (const c of list) sounds.set(c, said) }
  const codes = new Uint32Array(header.codes), codeAreas = new Uint16Array(header.codes)
  { let i = 0, last = 0; for (const n of numbers(part.codeGaps)) codes[i++] = last += n }
  { let i = 0, last = 0; for (const n of numbers(part.codeAreas)) codeAreas[i++] = last += n }
  return {
    country, level, parent, lat, lng, weight, local, latin: (p) => latins(p)[0], latins: (p) => latins(p).slice(1),
    variants: new Map(pairs.flatMap((c, i) => (i % 2 ? [] : [[c, pairs[i + 1]] as const]))), sounds,
    post(code) {
      if (code.length !== header.digits || !codes.length) return -1
      const n = +code
      let [low, high] = [0, codes.length]
      while (low < high) { const mid = (low + high) >> 1; if (codes[mid] < n) low = mid + 1; else high = mid }
      if (codes[low] === n) return codeAreas[low]
      // Japan's list only lacks the codes of large offices, whose last four digits start at 8000.
      if (country === "JP" && n % 10000 < 8000) return -1
      // Any other unlisted code is near its closest neighbour with the same beginning. China's list has large gaps.
      for (const length of header.digits === 6 ? [4, 3] : [3]) {
        const [near] = [low - 1, low].filter((i) => i >= 0 && i < codes.length && String(codes[i]).padStart(header.digits, "0").startsWith(code.slice(0, length))).sort((a, b) => Math.abs(codes[a] - n) - Math.abs(codes[b] - n))
        if (near !== undefined) return codeAreas[near]
      }
      return -1
    },
  }
}
