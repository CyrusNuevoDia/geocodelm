// node packs/sights/build/rare-index.ts [dir=packs/sights/dist] [cities=packs/join/dist/cities.bin] [budget=505000] [out=<dir>/rare.bin]
//
// Rebuild the 24-bit PR24 index from compiled country files. Keep one country
// per bucket, spending at most 505 KB after Brotli-11 by default.
import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { brotliCompressSync, constants } from "node:zlib"
import { parts, printAt, printOf, PR24_MAGIC, rareBucket } from "../format.ts"
import { openIndex, openWords } from "../index.ts"
import { openRouter } from "../../router/src/index.ts"
import { countriesFor } from "../../join/choose.ts"
import { marked, openCities } from "../../join/marks.ts"

const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const dir = option("dir", "packs/sights/dist")
const out = option("out", join(dir, "rare.bin"))
const budget = +option("budget", "505000")
if (!Number.isSafeInteger(budget) || budget <= 0) throw new Error("Expected a positive byte budget")
const read = (file: string) => new Uint8Array(readFileSync(file)).buffer
const words = openWords(read(join(dir, "words.bin")))
const index = openIndex(read(join(dir, "index.bin")))
const router = openRouter(read("packs/router/dist/router.bin"))
const cities = openCities(read(option("cities", "packs/join/dist/cities.bin")))

const counts = new Map<string, number>()
const names = new Map<number, { country: string; score: number }>()
function offer(print: number, country: string, score: number) {
  const prior = names.get(print)
  if (!prior || score > prior.score) names.set(print, { country, score })
}

function known(name: string, key: string, country: string, apart: boolean) {
  const span = { key, covered: 1, rest: "", words: 1, short: false, common: false }
  if (index.countries([span]).some((c) => c.country === country)) return true
  // An apart file needs an index hit even when the router opens its country.
  if (apart) return false
  return countriesFor(router.route(name, 6), null, undefined, undefined, marked(name, cities).named).some((r) => r.country === country)
}

// Insertion order breaks score ties, both for conflicting names and at the byte limit.
for (const folder of [dir, join(dir, "apart")]) {
  for (const file of readdirSync(folder).sort()) {
    if (!/^[A-Z]{2}\.bin$/.test(file)) continue
    const country = file.slice(0, 2)
    const { head: [count, ...sizes], take } = parts(readFileSync(join(folder, file)), 9)
    const [text, , , views, , aliases, prints, halves] = sizes.map(take)
    const labels = new TextDecoder().decode(text).split("\n")
    counts.set(country, count)
    for (let s = 0, p = 0; s < count; s++) {
      const popularity = views[s]
      if (popularity >= 80) {
        const key = words.keyOf(labels[s])
        if (!known(labels[s], key, country, folder !== dir)) offer(printOf(key), country, popularity + 12)
      }
      for (let i = 0; i < aliases[s]; i++, p++) {
        if (popularity < 72) continue
        // Aliases are stored in decreasing order of usage. The top alias of
        // very popular sights usually already appears in the famous index.
        const penalty = i === 0 && popularity >= 136 ? 30 : 0
        offer(printAt(prints, halves, p), country, popularity - 10 * Math.log2(2 + i) - penalty)
      }
    }
  }
}

const codes = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!)
const ids = new Map(codes.map((code, i) => [code, i]))
const sorted = [...names].sort((a, b) => b[1].score - a[1].score)
function encode(cap: number) {
  const buckets = new Map<number, number>()
  for (let i = 0; i < cap; i++) {
    const [print, { country }] = sorted[i]
    const bucket = rareBucket(print)
    if (!buckets.has(bucket)) buckets.set(bucket, ids.get(country)!)
  }
  const gaps: number[] = [], who: number[] = []
  let last = 0
  for (const [bucket, id] of [...buckets].sort((a, b) => a[0] - b[0])) {
    let gap = bucket - last
    while (gap > 127) {
      gaps.push((gap & 127) | 128)
      gap >>>= 7
    }
    gaps.push(gap)
    last = bucket
    who.push(id)
  }
  const head = new Uint32Array([PR24_MAGIC, codes.length, buckets.size, gaps.length])
  const bytes = Buffer.concat([new Uint8Array(head.buffer), Buffer.from(codes.join("")), Buffer.from(gaps), Buffer.from(who)])
  const br = brotliCompressSync(bytes, { params: {
    [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
  } }).length
  return { bytes, count: buckets.size, br }
}

// Stop within 2,000 names of the budget to bound the number of Brotli passes.
let lo = Math.min(100_000, sorted.length), hi = Math.min(sorted.length, 900_000)
let best = encode(lo)
if (best.br > budget) {
  hi = lo - 1
  lo = 0
  best = encode(0)
}
while (lo <= hi) {
  const mid = (lo + hi) >> 1
  const candidate = encode(mid)
  if (candidate.br <= budget) {
    best = candidate
    lo = mid + 2_000
  } else {
    hi = mid - 2_000
  }
}
if (!best.count || best.br > budget) throw new Error(`Cannot build a nonempty PR24 index within ${budget} bytes`)
writeFileSync(out, best.bytes)
console.log(`Wrote ${out}: ${best.count} buckets, ${best.bytes.length} B raw, ${best.br} B brotli-11 (budget ${budget})`)
