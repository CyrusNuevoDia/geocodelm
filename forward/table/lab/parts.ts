import { readFileSync } from "node:fs"
import { brotliCompressSync, constants } from "node:zlib"
import { toCell } from "../src/grid.ts"
const br = (b: Uint8Array) => Math.round(brotliCompressSync(b).length / 1000)
const code = (p: any) => `${p.country}.${p.region}`
const all = readFileSync(new URL("../../../data/train/places.jsonl", import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).sort((a, b) => b.population - a.population || a.id - b.id)
const o = (a: any, b: any) => (a < b ? -1 : a > b ? 1 : 0)
for (const n of [150000, 180000, 207000, all.length]) {
  const some = all.slice(0, n)
  const out: string[] = []
  for (const bits of [10, 11, 12]) {
    const ps = some.map((p) => ({ ...p, cell: toCell(p.lat, p.lng, bits) })).sort((a, b) => o(code(a), code(b)) || a.cell - b.cell || o(a.name, b.name))
    const gaps: number[] = []
    const high: number[] = []
    ps.forEach((p, i) => { const q = ps[i - 1]; let g = q && code(q) === code(p) ? p.cell - q.cell : p.cell; for (; g > 127; g = Math.floor(g / 128)) gaps.push((g % 128) | 128); gaps.push(g) })
    out.push(`cells@${bits} ${br(Uint8Array.from(gaps))}`)
    if (bits === 11) {
      out.push(`names ${br(Buffer.from(ps.map((p) => p.name).join("\n")))}`)
      for (const s of [1, 2, 3, 4, 8]) out.push(`pop/${s} ${br(Uint8Array.from(ps, (p) => Math.round(s * Math.log2(p.population + 1))))}`)
      const rs = [...Map.groupBy(ps, code)].map(([k, v]) => `${k.replace(".", "\t")}\t${v[0].regionName}\t${v.length}`).join("\n")
      out.push(`regions ${br(Buffer.from(rs))}`)
    }
  }
  console.log(n, "least pop", some.at(-1).population, out.join("  "))
}
