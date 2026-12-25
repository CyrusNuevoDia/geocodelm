// node forward/places/nearest.ts <list.tsv> <file>...
//
// For a store made by list.ts and build.ts from names of cities500 places: how often is the cities500 place nearest to the
// answer the one nearest to the position in the list? That's how well a caller can get the place back.
import { readFileSync } from "node:fs"
import { distanceKm, loadPlaces, type Place } from "../../bench/places.ts"
import { fold } from "../table/src/text.ts"
import { open } from "./reader.ts"

const squares = new Map<string, Place[]>()
const square = (lat: number, lng: number) => `${Math.floor(lat)},${Math.floor(lng)}`
for (const p of loadPlaces()) squares.get(square(p.lat, p.lng))?.push(p) ?? squares.set(square(p.lat, p.lng), [p])
function nearest(lat: number, lng: number) {
  const around = [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => squares.get(square(lat + a, lng + b)) ?? []))
  let [id, km] = [0, Infinity]
  for (const p of around) {
    const d = distanceKm(lat, lng, p.lat, p.lng)
    if (d < km) [id, km] = [p.id, d]
  }
  return id
}

const [list, ...files] = process.argv.slice(2)
const wanted = new Map<string, number>()
for (const line of readFileSync(list, "utf8").trimEnd().split("\n")) {
  const [name, lat, lng] = line.split("\t")
  if (!wanted.has(fold(name))) wanted.set(fold(name), nearest(+lat, +lng))
}
for (const file of files) {
  const { find } = open(new Uint8Array(readFileSync(file)))
  let [found, right] = [0, 0]
  for (const [name, id] of wanted) {
    const hit = find(name)
    if (!hit) continue
    found++
    right += +(nearest(hit.lat, hit.lng) === id)
  }
  console.log(`${file}: ${wanted.size} names, ${found} found, the right place for ${right} (${((100 * right) / wanted.size).toFixed(1)}%)`)
}
