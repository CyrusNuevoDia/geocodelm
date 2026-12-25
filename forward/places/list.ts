// node forward/places/list.ts <in.tsv> <which>
//
// Turns a plain list of names and positions into data/villages/<which>.tsv, which train.py and build.ts read.
// Columns in: name, lat, lng, and optionally region ("DE.01", otherwise that of the nearest place in cities500).
// The order stays, so put the names that matter most first. A name on several lines stands for its first position.
import { createWriteStream, readFileSync, renameSync } from "node:fs"
import { resolve } from "node:path"
import { distanceKm, loadPlaces } from "../../bench/places.ts"
import { fold } from "../table/src/text.ts"
import { same } from "./reader.ts"

const [input, which] = process.argv.slice(2)
const places = loadPlaces().sort((a, b) => a.lat - b.lat)
function nearest(lat: number, lng: number) {
  let [low, high] = [0, places.length]
  while (low < high) places[(low + high) >> 1].lat < lat ? (low = ((low + high) >> 1) + 1) : (high = (low + high) >> 1)
  let [best, km] = [places[0], Infinity]
  // Outwards from the same latitude, until a degree of latitude alone is farther than the best.
  const look = (from: number, step: number) => {
    for (let i = from; places[i] && Math.abs(places[i].lat - lat) * 111 < km; i += step) {
      const d = distanceKm(lat, lng, places[i].lat, places[i].lng)
      if (d < km) [best, km] = [places[i], d]
    }
  }
  look(low, 1)
  look(low - 1, -1)
  return `${best.country}.${best.region}`
}

type Row = { lat: number; lng: number; region: string }
const named = new Map<string, Row[]>()
for (const line of readFileSync(input, "utf8").split("\n")) {
  const [name, lat, lng, region] = line.split("\t")
  const key = same(fold(name))
  if (!key) continue
  const row = { lat: +lat, lng: +lng, region: region || nearest(+lat, +lng) }
  named.get(key)?.push(row) ?? named.set(key, [row])
}
// build.ts wants names borne once before the others.
const rows = [...named].map(([key, all]) => [key, all[0].lat, all[0].lng, all[0].region, all.length, all.filter((r) => distanceKm(r.lat, r.lng, all[0].lat, all[0].lng) <= 25).length] as const)
const file = resolve(import.meta.dirname, `../../data/villages/${which}.tsv`)
const out = createWriteStream(`${file}.part`)
for (const row of [...rows.filter((r) => r[4] === 1), ...rows.filter((r) => r[4] > 1)]) out.write(row.join("\t") + "\n")
await new Promise((done) => out.end(done))
renameSync(`${file}.part`, file)
console.log(`${file}: ${rows.length} names, ${rows.filter((r) => r[4] === 1).length} on one line only`)
