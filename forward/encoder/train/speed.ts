// node train/speed.ts <folder>   Startup and query times, best of a few runs.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
const { open } = await import(resolve(process.argv[2], "dist/index.js"))
const opens: number[] = []
let g: any
for (let i = 0; i < 4; i++) { const t = performance.now(); g = await open(); opens.push(performance.now() - t) }
const queries = readFileSync(new URL("../work/validation.txt", import.meta.url), "utf8").split("\n").filter((_, i) => i % 5000 === 0)
const best = queries.map((q) => { let ms = Infinity; for (let i = 0; i < 6; i++) { const t = performance.now(); g.forward(q); ms = Math.min(ms, performance.now() - t) } return ms }).sort((a, b) => a - b)
const parts = { encode: 0, search: 0, read: 0 }
for (const q of queries) {
  let [a, b, c] = [Infinity, Infinity, Infinity]
  for (let i = 0; i < 6; i++) {
    const t0 = performance.now(); g.model.encode(q); const t1 = performance.now(); const found = g.model.search(32).map((x: any) => x.place); const t2 = performance.now(); g.model.read(found); const t3 = performance.now()
    a = Math.min(a, t1 - t0); b = Math.min(b, t2 - t1); c = Math.min(c, t3 - t2)
  }
  parts.encode += a / queries.length; parts.search += b / queries.length; parts.read += c / queries.length
}
console.log({ startup: opens.map(Math.round), queries: best.length, p50: best[best.length >> 1], p95: best[Math.floor(best.length * 0.95)], parts, megabytes: g.model.bytes() / 1e6 })
