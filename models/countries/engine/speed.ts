// node --expose-gc models/countries/engine/speed.ts <folder of packs> [ISO codes]
// Each pack in a process of its own: opening it cold, then searches, then what stays in memory.
import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { isHeld, rows } from "../../../evals/countries/test/regional/rows.ts"

const [folder, ...asked] = process.argv.slice(2)
if (!process.env.ONE_PACK) console.log((await import("node:os")).cpus()[0].model)
if (process.env.ONE_PACK) {
  const { openPack } = await import("./index.ts")
  const file = readFileSync(`${folder}/${asked[0]}.bin`)
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
  const memory = () => (globalThis.gc?.(), process.memoryUsage())
  const before = memory()
  const began = performance.now()
  const pack = openPack(bytes)
  const cold = performance.now() - began
  const mine = rows.filter((r) => !isHeld(r) && r.country === asked[0]).map((r) => r.query)
  const searches = [...mine, ...rows.filter((r) => !isHeld(r)).slice(0, 200).map((r) => r.query)]
  const time = (list: string[]) => list.map((q) => { const t = performance.now(); pack.find(q); return performance.now() - t }).sort((a, b) => a - b)
  const first = time(searches.slice(0, 1))[0]
  const [own, all] = [time(mine.length ? mine : searches), time(searches)]
  const after = memory()
  const at = (list: number[], share: number) => +list[Math.floor((list.length - 1) * share)].toFixed(2)
  const again = performance.now()
  openPack(bytes)
  console.log(JSON.stringify({ country: asked[0], "file MB": +(bytes.byteLength / 1e6).toFixed(2), "open ms": +cold.toFixed(1), "again ms": +(performance.now() - again).toFixed(1), "first ms": +first.toFixed(2), "median ms": at(own, 0.5), "95% ms": at(own, 0.95), "most ms": at(all, 1), "MB with file": +((after.heapUsed + after.arrayBuffers - before.heapUsed - before.arrayBuffers + bytes.byteLength) / 1e6).toFixed(1) }))
  process.exit()
}
const countries = asked.length ? asked : readdirSync(folder).filter((f) => /^[A-Z]{2}\.bin$/.test(f)).sort((a, b) => statSync(`${folder}/${b}`).size - statSync(`${folder}/${a}`).size).slice(0, 14).map((f) => f.slice(0, 2))
const results = countries.map((c) => {
  const { stdout, stderr } = spawnSync(process.execPath, ["--expose-gc", process.argv[1], folder, c], { env: { ...process.env, ONE_PACK: "1" }, encoding: "utf8" })
  return stdout ? JSON.parse(stdout) : { country: c, error: stderr.slice(0, 200) }
})
console.table(results)
