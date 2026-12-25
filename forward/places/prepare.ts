// node forward/places/prepare.ts [local]
//
// Writes data/villages/{benchmark,release}.tsv: every settlement name in GeoNames, in the order packages take them.
// Columns: folded name, lat, lng, region ("DE.01"), how many settlements bear the name, how many of those are within 25 km of this one.
// With `local` it writes {benchmark,release}-local.tsv, which also have the names in each country's own script (local.ts).
//
// The order is PLAN.md's rule: names borne by one settlement first, then the rest, each by a fixed hash.
// A shared name stands for its most populous bearer. The benchmark lists leave out what cities500 knows within 25 km.
import { createHash } from "node:crypto"
import { createReadStream, createWriteStream, mkdirSync, renameSync } from "node:fs"
import { createInterface } from "node:readline"
import { resolve } from "node:path"
import { fold as benchFold } from "../../bench/noise.ts"
import { distanceKm, loadPlaces } from "../../bench/places.ts"
import { fold } from "../table/src/text.ts"
import { localNames } from "./local.ts"
import { same } from "./reader.ts"

const NEAR_KM = 25
const GONE = new Set(["PPLQ", "PPLW", "PPLH", "PPLCH"]) // abandoned, destroyed, historical
const data = resolve(import.meta.dirname, "../../data")
const local = process.argv[2] === "local"

type Point = { lat: number; lng: number }
type Settlement = Point & { id: number; region: string; population: number; known: boolean }

/** The benchmark folds differently from the package (ß, ł, ø), so a name counts as known under either, and with umlauts written out. */
const spellings = (name: string) => [...new Set([fold(name), fold(name, true), benchFold(name)])]
const near = (a: Point, b: Point) => distanceKm(a.lat, a.lng, b.lat, b.lng) <= NEAR_KM

const known = new Map<string, Point[]>()
const towns = new Set<number>()
for (const p of loadPlaces()) {
  towns.add(p.id)
  for (const name of new Set([p.name, p.ascii, ...p.aliases].flatMap(spellings))) known.get(name)?.push(p) ?? known.set(name, [p])
}

const named = new Map<string, Settlement[]>()
const count = { settlements: 0, withLocal: 0, locals: 0 }
for await (const line of createInterface({ input: createReadStream(`${data}/geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  if (!fold(c[1]) || GONE.has(c[7])) continue
  count.settlements++
  const s: Settlement = { id: +c[0], lat: +c[4], lng: +c[5], region: `${c[8]}.${c[10]}`, population: +c[14], known: false }
  // A local name of a town in cities500 may be held out for the benchmark, so there the list takes in all of a settlement's names.
  const others = local && c[3] ? c[3].split(",") : []
  s.known = (local && towns.has(s.id)) || [c[1], c[2], ...others].some((name) => spellings(name).some((n) => known.get(n)?.some((p) => near(p, s))))
  const locals = local ? localNames(c[8], c[3]).map((name) => same(fold(name))) : []
  const keys = new Set([local ? same(fold(c[1])) : fold(c[1]), ...locals])
  keys.delete("")
  count.withLocal += +(locals.length > 0)
  count.locals += new Set(locals).size
  for (const key of keys) named.get(key)?.push(s) ?? named.set(key, [s])
}

const rows = [...named].map(([key, bearers]) => {
  const best = bearers.reduce((a, b) => (b.population - a.population || a.id - b.id) > 0 ? b : a)
  return {
    line: [key, best.lat, best.lng, best.region, bearers.length, bearers.filter((b) => near(b, best)).length].join("\t"),
    shared: bearers.length > 1,
    order: createHash("sha256").update(`village:${key}`).digest("hex").slice(0, 16),
    known: best.known,
    local: /[^\x00-\x7f]/.test(key),
  }
})
rows.sort((a, b) => +a.shared - +b.shared || (a.order < b.order ? -1 : 1))

mkdirSync(`${data}/villages`, { recursive: true })
for (const [name, kept] of [["benchmark", rows.filter((r) => !r.known)], ["release", rows]] as const) {
  const file = `${data}/villages/${name}${local ? "-local" : ""}.tsv`
  const out = createWriteStream(`${file}.part`)
  for (const { line } of kept) if (!out.write(line + "\n")) await new Promise((go) => out.once("drain", go))
  await new Promise((done) => out.end(done))
  renameSync(`${file}.part`, file)
  const alone = kept.filter((r) => !r.shared)
  console.log(name, { ...count, names: kept.length, borneByOne: alone.length, local: kept.filter((r) => r.local).length, localBorneByOne: alone.filter((r) => r.local).length })
}
