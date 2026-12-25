// Load time, memory and time per search of the package in <folder>, alone on its machine: node --expose-gc speed.mjs <folder>
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
const { openAreas, parsePoint } = await import(resolve(process.argv[2], "index.js"))
const file = readFileSync(resolve(process.argv[2], "areas.bin"))
const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.length)
const rows = readFileSync("data/areas-test/tuning.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const at = (ms, share) => ms.sort((a, b) => a - b)[Math.floor(ms.length * share)].toFixed(3)
const time = (run) => { const started = performance.now(); run(); return performance.now() - started }
gc()
const before = process.memoryUsage().heapUsed
const first = time(() => openAreas(bytes))
const index = openAreas(bytes)
gc()
console.log(`first load ${first.toFixed(0)} ms, later ones ${at(Array.from({ length: 9 }, () => time(() => openAreas(bytes))), 0.5)} ms, memory ${((process.memoryUsage().heapUsed - before) / 1e6).toFixed(1)} MB`)
for (let warm = 0; warm < 2; warm++) rows.forEach((r) => index.find(r.query, r.options))
const finds = rows.map((r) => time(() => index.find(r.query, r.options)))
const points = rows.map((r) => time(() => parsePoint(r.query)))
console.log(`find: median ${at(finds, 0.5)} ms, 95th percentile ${at(finds, 0.95)}, slowest ${at(finds, 0.9999)}. parsePoint: median ${at(points, 0.5)}, 95th percentile ${at(points, 0.95)}`)
