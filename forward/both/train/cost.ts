// node --expose-gc train/cost.ts <package>...   Startup time, memory with everything loaded, and time per search.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
const heaps = new Set<WebAssembly.Memory>()
const { grow } = WebAssembly.Memory.prototype
WebAssembly.Memory.prototype.grow = function (pages) { heaps.add(this); return grow.call(this, pages) }
const megabytes = (n: number) => `${(n / 1e6).toFixed(1)} MB`
const rows = readFileSync(new URL("../../../data/bench/dev.jsonl", import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r, i) => r.kind !== "reverse" && i % 16 === 0)
const { cases, isHeld } = await import("../../../bench/cases.ts")
const real = cases.filter((c, i) => !isHeld(c.query) && !c.kind.startsWith("reverse") && i % 2 === 0)
for (const folder of process.argv.slice(2)) {
  heaps.clear()
  const { open } = await import(resolve(folder, "dist/index.js"))
  globalThis.gc?.()
  const before = process.memoryUsage()
  const began = performance.now()
  const geocoder = await open()
  const startup = performance.now() - began
  for (const { query } of rows.slice(0, 60)) geocoder.forward(query)
  const time = (queries: string[]) => {
    const all = queries.map((q) => { const at = performance.now(); geocoder.forward(q); return performance.now() - at }).sort((a, b) => a - b)
    return `median ${all[all.length >> 1].toFixed(1)} ms, 95% under ${all[Math.floor(all.length * 0.95)].toFixed(1)} ms, worst ${all.at(-1)!.toFixed(1)} ms`
  }
  const bench = time(rows.map((r) => r.query))
  const searches = time(real.map((c) => c.query))
  globalThis.gc?.()
  const after = process.memoryUsage()
  const wasm = [...heaps].reduce((sum, m) => sum + m.buffer.byteLength, 0)
  const [heap, buffers] = [after.heapUsed - before.heapUsed, after.arrayBuffers - before.arrayBuffers]
  console.log(`${folder}: startup ${startup.toFixed(0)} ms; memory ${megabytes(heap + buffers + wasm)} (WebAssembly ${megabytes(wasm)}, buffers ${megabytes(buffers)}, objects ${megabytes(heap)})\n  bench: ${bench}\n  real:  ${searches}`)
}
