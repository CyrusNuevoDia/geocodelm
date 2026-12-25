// node train/messy.ts <folder>   How often a package puts data/bench/messy.jsonl within 25 km, overall and by what was done to the text.
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { distanceKm } from "../../../bench/places.ts"
const { open } = await import(resolve(process.argv[2], "dist/index.js"))
const geocoder = await open()
const rows = readFileSync(new URL("../../../data/bench/messy.jsonl", import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const tally = new Map<string, [right: number, total: number]>()
for (const { query, did, lat, lng } of rows) {
  const hit = geocoder.forward(query)
  const right = +(hit !== null && distanceKm(lat, lng, hit.lat, hit.lng) <= 25)
  for (const k of ["all", ...did]) { const t = tally.get(k) ?? [0, 0]; tally.set(k, [t[0] + right, t[1] + 1]) }
}
for (const [k, [right, total]] of [...tally].sort((a, b) => b[1][1] - a[1][1])) console.log(k.padEnd(20), ((100 * right) / total).toFixed(1).padStart(5), total)
