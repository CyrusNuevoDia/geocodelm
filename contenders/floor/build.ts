// node contenders/floor/build.ts [places] [bits]   ->   contenders/floor/dist
import { execFileSync } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { loadPlaces, loadRegions } from "../../bench/places.ts"
import { fromCell, toCell } from "./src/grid.ts"

const [limit = Infinity, bits = 14] = process.argv.slice(2).map(Number)
if (!(limit > 0 && bits > 0 && bits <= 16)) throw Error("usage: node build.ts [places > 0] [bits 1-16]")
const dist = new URL("dist/", import.meta.url)
const regionNames = loadRegions()
const code = (p: { country: string; region: string }) => `${p.country}.${p.region}`
const places = loadPlaces()
  .slice(0, limit)
  .map((p) => ({ ...p, cell: toCell(p.lat, p.lng, bits) }))
  .sort((a, b) => (code(a) < code(b) ? -1 : code(a) > code(b) ? 1 : a.cell - b.cell))

for (const p of places.slice(0, 5000)) {
  const [lat, lng] = fromCell(p.cell, bits)
  if (Math.abs(lat - p.lat) > 180 / 2 ** bits || Math.abs(lng - p.lng) > 360 / 2 ** bits) throw Error(`cell round trip failed for ${p.name}`)
}

const gaps: number[] = []
const sizes = new Map<string, number>()
places.forEach((p, i) => {
  const previous = places[i - 1]
  let gap = previous && code(previous) === code(p) ? p.cell - previous.cell : p.cell
  for (; gap > 127; gap = Math.floor(gap / 128)) gaps.push((gap % 128) | 128)
  gaps.push(gap)
  sizes.set(code(p), (sizes.get(code(p)) ?? 0) + 1)
})
const names = Buffer.from(places.map((p) => p.name).join("\n"))
const regions = Buffer.from([...sizes].map(([k, n]) => [...k.split("."), regionNames.get(k) ?? "", n].join("\t")).join("\n"))
const cells = Uint8Array.from(gaps)
const populations = Uint8Array.from(places, (p) => Math.round(8 * Math.log2(p.population + 1)))
const header = new Uint8Array(Uint32Array.of(places.length, bits, names.length, regions.length, cells.length).buffer)

mkdirSync(dist, { recursive: true })
writeFileSync(new URL("places.bin", dist), Buffer.concat([header, names, regions, cells, populations]))
execFileSync("bun", ["build", new URL("src/index.ts", import.meta.url).pathname, "--target=node", "--minify", `--outfile=${new URL("index.js", dist).pathname}`])
