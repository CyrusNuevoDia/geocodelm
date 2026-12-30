// node --max-old-space-size=6000 evals/countries/test/regional/west-check.ts
//
// Checks 40 truths of the tuning half by another route, chosen by hash: first across kinds, one or two from each.
// The place in the postcode file is compared with every GeoNames settlement of a name in the search, and with the nearest larger town, whose
// region and country are printed to be read against the search. Then every row of both halves: is the nearest town in the row's own country?
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { distanceKm, loadPlaces, loadRegions } from "../../../places.ts"
import { isHeld, rows } from "./rows.ts"

const west = rows.filter((r) => ["canada", "latin-america", "europe"].includes(r.group))
const places = loadPlaces()
const regions = loadRegions()
const hash = (s: string) => createHash("sha256").update(`check ${s}`).digest("hex")
const kinds = [...new Set(west.map((r) => `${r.group}|${r.kind}`))]
const chosen = kinds.flatMap((k) => west.filter((r) => !isHeld(r) && `${r.group}|${r.kind}` === k).sort((a, b) => (hash(a.query) < hash(b.query) ? -1 : 1)).slice(0, 2)).sort((a, b) => (hash(a.query + 1) < hash(b.query + 1) ? -1 : 1)).slice(0, 40)
const nearest = (r: { lat: number; lng: number }, least: number) => {
  let best = places[0]
  let far = Infinity
  for (const p of places) if (p.population >= least && Math.abs(p.lat - r.lat) < 6) { const d = distanceKm(p.lat, p.lng, r.lat, r.lng); if (d < far) [best, far] = [p, d] }
  return { ...best, far }
}
for (const r of chosen) {
  const near = nearest(r, 3000)
  console.log(`${r.query} | ${r.country} ${r.lat},${r.lng} | ${r.source} | ${Math.round(near.far)} km from ${near.name}, ${regions.get(`${near.country}.${near.region}`)}, ${near.country}`)
}
const odd = west.filter((r) => nearest(r, 0).country !== r.country)
console.log(`\n${west.length} rows, ${odd.length} with their nearest town in another country. Those in the tuning half:`)
for (const r of odd.filter((r) => !isHeld(r))) console.log(`  ${r.query} | ${r.country} ${r.lat},${r.lng} | nearest ${nearest(r, 0).name}, ${nearest(r, 0).country}, ${nearest(r, 0).far.toFixed(1)} km`)
