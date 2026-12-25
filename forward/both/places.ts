import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { type Alias, BITS, type Place } from "../encoder/places.ts"
import { toCell } from "../encoder/src/grid.ts"

const TRAIN = resolve(import.meta.dirname, "../../data/train")
const lines = (file: string) => readFileSync(file, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))

/**
 * As loadTrain in ../encoder/places.ts, from any folder: places in shipping order, and aliases that point at that order. `most` keeps
 * only the places that are worth their bytes, and `sure` is what train/doubt.py wrote for the same folder's aliases.
 */
export function loadPlaces({ folder = TRAIN, bits = BITS, most = Infinity, sureFile }: { folder?: string; bits?: number; most?: number; sureFile?: string } = {}) {
  const places: Place[] = worthwhile(lines(resolve(folder, "places.jsonl")), most)
    .map((p) => ({ ...p, code: `${p.country}.${p.region}`, cell: toCell(p.lat, p.lng, bits) }))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.cell - b.cell || b.population - a.population || a.id - b.id))
  const index = new Map(places.map((p, i) => [p.id, i]))
  const listed: { id: number; text: string }[] = lines(resolve(folder, "aliases.jsonl"))
  const there = listed.map((a) => index.has(a.id))
  const aliases: Alias[] = listed.filter((_, i) => there[i]).map((a) => ({ place: index.get(a.id)!, text: a.text }))
  const doubts = sureFile && readFileSync(sureFile)
  const sure = doubts ? new Float32Array(new Uint8Array(doubts).buffer).filter((_, i) => there[i]) : undefined
  if (sure && sure.length !== aliases.length) throw Error(`${sureFile} was made for another list of aliases`)
  return { places, aliases, sure }
}

/** As in ../table/build.ts: biggest first, unless a name takes many more bytes than others. One that another place already has costs little. */
function worthwhile(places: Place[], most: number) {
  if (most >= places.length) return places
  const seen = new Set<string>()
  const value = new Map(places.toSorted((a, b) => b.population - a.population || a.id - b.id).map((p) => {
    const bytes = 1.2 + (seen.has(p.name) ? Math.min(2.5, 0.4 * p.name.length) : 0.4 * Buffer.byteLength(p.name))
    seen.add(p.name)
    return [p, (p.population + 3000) / bytes]
  }))
  const ranked = places.toSorted((a, b) => value.get(b)! - value.get(a)!)
  // The encoder numbers countries by their order in the list, so none may drop out.
  const first = new Map(ranked.toReversed().map((p) => [p.country, p]))
  return [...new Set([...first.values(), ...ranked])].slice(0, most)
}
