// node packs/test/check.ts
//
// Checks the rows made here by a route that their makers didn't use: the nearest town in cities500 has to be in the row's own country.
// Prints totals for both halves, and lists odd rows of the tuning half only.
import { distanceKm, loadPlaces } from "../../bench/places.ts"
import { rows as earlier } from "../../extras/regions/test/rows.ts"
import { isHeld, placeOf, rows } from "./rows.ts"

const own = rows.slice(earlier.length)
const cells = Map.groupBy(loadPlaces(), (p) => `${Math.floor(p.lat)},${Math.floor(p.lng)}`)
function nearest({ lat, lng }: { lat: number; lng: number }) {
  let best = { km: Infinity, name: "nothing within a degree", country: "" }
  for (const up of [-1, 0, 1])
    for (const right of [-1, 0, 1])
      for (const p of cells.get(`${Math.floor(lat) + up},${Math.floor(lng) + right}`) ?? []) {
        const km = distanceKm(p.lat, p.lng, lat, lng)
        if (km < best.km) best = { km, name: p.name, country: p.country }
      }
  return best
}
const checked = own.map((r) => ({ ...r, near: nearest(r) }))
const odd = checked.filter((r) => r.near.country !== r.country)
console.table(Object.fromEntries([...Map.groupBy(checked, (r) => r.country)].map(([country, of]) => {
  const all = rows.filter((r) => r.country === country)
  return [country, { made: of.length, "in all": all.length, tuning: all.filter((r) => !isHeld(r)).length, held: all.filter(isHeld).length, places: new Set(all.map(placeOf)).size, "nearest town abroad": of.filter((r) => r.near.country !== country).length, "over 50 km from any town": of.filter((r) => r.near.km > 50).length }]
})))
console.log(`${own.length} rows made here, ${odd.length} with their nearest town in another country. ${rows.length - new Set(rows.map((r) => r.query)).size} texts twice.`)
for (const r of odd.filter((r) => !isHeld(r))) console.log(`  ${r.query} | ${r.country} ${r.lat},${r.lng} | ${r.near.name}, ${r.near.country}, ${r.near.km.toFixed(0)} km`)
