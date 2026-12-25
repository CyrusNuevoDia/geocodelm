// node --max-old-space-size=18000 extras/zones/build/extract.ts [reverse package]
//
// Collects what the builder may learn from: every settlement but the test's reserved tenth, plus cities500. Writes to data/zones/build:
//   zones.json          each country's zones, with the place each is named after
//   points/<code>.tsv   for each country with several zones, its settlements, with their region as each direction's package names it
import { createReadStream, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { loadPlaces, loadRegions } from "../../../bench/places.ts"
import { data, isReserved, rules } from "../test/rows.ts"
import { listed, type Zone } from "./tz.ts"

const reverse = await (await import(new URL(`../../../${process.argv[2] ?? "reverse/table/10mb"}/dist/index.js`, import.meta.url).href)).open()
const people = new Map(loadPlaces().map((p) => [p.id, p.population + 1])), regions = loadRegions()

type Row = { id: number; lat: number; lng: number; country: string; region: string; zone: string; people: number }
const rows: Row[] = []
for await (const line of createInterface({ input: createReadStream(`${data}/geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  const id = +c[0]
  if (!c[17] || (isReserved(id) && !people.has(id))) continue
  rows.push({ id, lat: +c[4], lng: +c[5], country: c[8], region: regions.get(`${c[8]}.${c[10]}`) ?? "", zone: c[17], people: people.get(id) ?? 0 })
}

const ids = reverse.label(Float64Array.from(rows, (r) => r.lat), Float64Array.from(rows, (r) => r.lng))
const named = new Map<string, { country: string; region: string }>()
const found = rows.map((r, i) => {
  const key = `${ids.country[i]} ${ids.region[i]}`
  const answer = named.get(key) ?? { country: "", region: "", ...reverse.reverse(r.lat, r.lng) }
  if (!named.has(key)) named.set(key, answer)
  return answer
})

const most = (of: Map<string, number>) => [...of].sort((a, b) => b[1] - a[1])[0][0]
const tally = (keys: string[]) => keys.reduce((of, key) => of.set(key, (of.get(key) ?? 0) + 1), new Map<string, number>())
const zones: Record<string, Zone[]> = {}
for (const z of listed) (zones[z.country] ??= []).push(z)
for (const [country, of] of Map.groupBy(rows.keys(), (i) => rows[i].country)) {
  // tz leaves out Kosovo, so there GeoNames decides.
  if (!zones[country]) {
    const zone = most(tally(of.map((i) => rows[i].zone))), { lat, lng } = rows[of.find((i) => rows[i].zone === zone)!]
    console.log(`tz doesn't list ${country}: ${zone}`)
    zones[country] = [{ country, zone, lat, lng }]
  }
}
for (const [country, of] of Map.groupBy(rows.keys(), (i) => rows[i].country)) {
  // The maps behind reverse file some territories under another country.
  const under = most(tally(of.map((i) => found[i].country).filter(Boolean).concat("")))
  if (!under || under === country) continue
  console.log(`reverse says ${under} for most of ${country}`)
  zones[under]?.push(...zones[country].map((z) => ({ ...z, country: under })))
}

rmSync(`${data}/zones/build`, { recursive: true, force: true })
mkdirSync(`${data}/zones/build/points`, { recursive: true })
writeFileSync(`${data}/zones/build/zones.json`, JSON.stringify(zones))
const several = new Map(Object.entries(zones).filter(([, of]) => new Set(of.map((z) => rules(z.zone))).size > 1).map(([country]) => [country, [] as string[]]))
rows.forEach((r, i) => {
  for (const country of new Set([r.country, found[i].country]))
    several.get(country)?.push([r.id, r.lat, r.lng, r.country, r.region, found[i].country, found[i].region, r.zone, r.people].join("\t"))
})
for (const [country, lines] of several) writeFileSync(`${data}/zones/build/points/${country}.tsv`, lines.join("\n"))
console.log(`${rows.length} settlements, ${several.size} countries with several zones: ${[...several].map(([c, l]) => `${c} ${l.length}`).join(", ")}`)
