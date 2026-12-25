// node test/speed.ts <package folder>: CPU time to open, for single queries across the world, and for label() over an area.
// CPU time holds steadier than the clock on a busy machine.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"

const cpu = () => process.cpuUsage().user / 1000
const show = (name: string, ms: number) => console.log(name, ms.toFixed(1), "ms")

const began = cpu()
const { open } = await import(resolve(process.argv[2], "dist/index.js"))
const package_ = await open()
show("open", cpu() - began)

const points = readFileSync("../../data/reverse/dev.jsonl", "utf8").trim().split("\n").map((line) => JSON.parse(line))
const times: number[] = []
for (let i = 0; i < points.length; i += 8) {
  const start = cpu()
  package_.reverse(points[i].lat, points[i].lng)
  times.push(cpu() - start)
}
times.sort((a, b) => a - b)
for (const share of [0.5, 0.95, 0.999]) show(`query p${share * 100}`, times[Math.floor(times.length * share)])

const area = (south: number, west: number, size: number) => [south, west].map((from) => Float64Array.from({ length: 1e6 }, () => from + Math.random() * size))
for (const [name, south, west, size] of [["Paris region", 48.3, 1.7, 1], ["France", 43, -1, 7]] as const) {
  const [lats, lngs] = area(south, west, size)
  const start = cpu()
  package_.label(lats, lngs)
  console.log(`label() in ${name}:`, Math.round(1e9 / (cpu() - start)), "points per second")
}
