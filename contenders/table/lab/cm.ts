import { brotliCompressSync, constants } from "node:zlib"
import { mixedBits } from "../../../bench/entropy.ts"
import { loadPlaces } from "../build/data.ts"
import { toCell } from "../src/grid.ts"
const code = (p: any) => `${p.country}.${p.region}`
const places = loadPlaces().map((p) => ({ ...p, cell: toCell(p.lat, p.lng, 14) })).sort((a, b) => (code(a) < code(b) ? -1 : code(a) > code(b) ? 1 : a.cell - b.cell))
const br = (b: Uint8Array) => brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_LGWIN]: 22, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }).length
const names = Buffer.from(places.map((p) => p.name).join("\n"))
let t = performance.now()
console.log("names", names.length, "br", br(names), "cm", (mixedBits(names) / 8) | 0, "ms", performance.now() - t)
const gaps: number[] = []; let bits = 0
places.forEach((p, i) => { const q = places[i - 1]; let g = q && code(q) === code(p) ? p.cell - q.cell : p.cell; bits += Math.log2(g + 1); for (; g > 127; g = Math.floor(g / 128)) gaps.push((g % 128) | 128); gaps.push(g) })
console.log("cells br", br(Uint8Array.from(gaps)), "cm", (mixedBits(Uint8Array.from(gaps)) / 8) | 0)
for (const s of [8, 4, 3, 2]) { const pop = Uint8Array.from(places, (p) => Math.round(s * Math.log2(p.population + 1))); console.log("pop", s, "br", br(pop), "cm", (mixedBits(pop) / 8) | 0) }
