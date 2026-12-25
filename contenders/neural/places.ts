import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { toCell } from "./src/grid.ts"

export const BITS = 14
const load = (file: string) =>
  readFileSync(new URL(`../../data/train/${file}`, import.meta.url), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

export type Place = {
  id: number; name: string; ascii: string; lat: number; lng: number
  country: string; region: string; regionName: string; population: number
  code: string; cell: number
}
export type Alias = { place: number; text: string }

/** Places in shipping order: by region, then along the Hilbert curve. Aliases point at that order. */
export function loadTrain() {
  const places: Place[] = load("places.jsonl")
    .map((p) => ({ ...p, code: `${p.country}.${p.region}`, cell: toCell(p.lat, p.lng, BITS) }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.cell - b.cell || b.population - a.population || a.id - b.id))
  const index = new Map(places.map((p, i) => [p.id, i]))
  const aliases: Alias[] = load("aliases.jsonl").map((a) => ({ place: index.get(a.id)!, text: a.text }))
  return { places, aliases }
}

export function random(seed: string) {
  let a = createHash("sha256").update(seed).digest().readUInt32LE()
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}
