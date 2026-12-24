// How many places fit in a budget with no model: names, regions, coordinates and population rank.
import { brotliCompressSync, constants } from "node:zlib"
import { mixedBits } from "./entropy.ts"
import { loadPlaces, loadRegions, type Place } from "./places.ts"

const brotli = (b: Uint8Array) =>
  brotliCompressSync(b, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_LGWIN]: 24,
      [constants.BROTLI_PARAM_SIZE_HINT]: b.length,
    },
  }).length

function hilbert(x: number, y: number, bits: number): number {
  let d = 0
  for (let s = 2 ** (bits - 1); s >= 1; s /= 2) {
    const rx = x & s ? 1 : 0
    const ry = y & s ? 1 : 0
    d += s * s * ((3 * rx) ^ ry)
    if (!ry) {
      if (rx) [x, y] = [s - 1 - (x & (s - 1)), s - 1 - (y & (s - 1))]
      else [x, y] = [x & (s - 1), y & (s - 1)]
      ;[x, y] = [y, x]
    } else [x, y] = [x & (s - 1), y & (s - 1)]
  }
  return d
}

const cell = (p: Place, bits: number) => {
  const n = 2 ** bits
  return hilbert(
    Math.min(n - 1, Math.floor(((p.lng + 180) / 360) * n)),
    Math.min(n - 1, Math.floor(((p.lat + 90) / 180) * n)),
    bits,
  )
}

function varints(values: number[]): Uint8Array {
  const out: number[] = []
  for (let v of values) {
    while (v >= 128) {
      out.push((v % 128) | 128)
      v = Math.floor(v / 128)
    }
    out.push(v)
  }
  return Uint8Array.from(out)
}

const utf8 = (s: string) => new TextEncoder().encode(s)
const kb = (n: number) => (n / 1000).toFixed(0).padStart(5)
const all = loadPlaces()
const regions = loadRegions()
const BITS = 14 // 0.022° x 0.011°, so a cell centre is within about 1.4 km

console.log("places  min_pop | names_br names_cm  coords  regions  pop | total_br total_cm  KB")
for (const n of [10_000, 25_000, 50_000, 75_000, 100_000, 150_000, all.length]) {
  const tier = all.slice(0, n)
  const cells = new Map(tier.map((p) => [p, cell(p, BITS)]))
  const key = (p: Place) => `${p.country}.${p.region}`
  const sorted = [...tier].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : cells.get(a)! - cells.get(b)!))

  const names = utf8(sorted.map((p) => p.name).join("\n"))
  const deltas = sorted.map((p, i) => {
    const prev = sorted[i - 1]
    return prev && key(prev) === key(p) ? cells.get(p)! - cells.get(prev)! : cells.get(p)!
  })
  const runs = new Map<string, number>()
  for (const p of sorted) runs.set(key(p), (runs.get(key(p)) ?? 0) + 1)
  const regionTable = utf8([...runs].map(([k, count]) => `${k}\t${regions.get(k) ?? ""}\t${count}`).join("\n"))
  const pops = Uint8Array.from(sorted.map((p) => Math.round(Math.log2(p.population + 1))))

  const namesBr = brotli(names)
  const namesCM = Math.ceil(mixedBits(names) / 8)
  const rest = [brotli(varints(deltas)), brotli(regionTable), brotli(pops)]
  const restTotal = rest.reduce((a, b) => a + b)
  console.log(
    `${String(n).padStart(6)} ${String(tier.at(-1)!.population).padStart(8)} |    ${kb(namesBr)}    ${kb(namesCM)}   ${rest.map(kb).join("    ")} |    ${kb(namesBr + restTotal)}    ${kb(namesCM + restTotal)}`,
  )
}
