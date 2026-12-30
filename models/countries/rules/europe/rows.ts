// The searches this group is measured on, for score.ts: the packs' test (evals/countries/test, which has the regional one in it), the real searches of evals/forward/outside.ts that lie in Europe,
// and those written by hand in written.txt. All with the country their answer is in. One half at a time, and only totals of the held one may be shown.
import { readFileSync } from "node:fs"
import { cases, isHeld as heldOutside, moreCases } from "../../../../evals/cases.ts"
import { distanceKm, loadPlaces } from "../../../../evals/places.ts"
import { isHeld, rows } from "../../../../evals/countries/test/rows.ts"
import { OWN } from "./countries.ts"

export type Row = { set: "regional" | "real" | "written"; country: string; kind: string; query: string; lat: number; lng: number; km: number; source: string }

const own = new Set(OWN)
const places = loadPlaces()
const cells = Map.groupBy(places, (p) => `${Math.floor(p.lat)},${Math.floor(p.lng)}`)
const around = (lat: number, lng: number) => [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => cells.get(`${Math.floor(lat) + a},${Math.floor(lng) + b}`) ?? []))

/** The real searches don't say their country, so it's that of the nearest town, except for the French addresses. */
function countryAt(lat: number, lng: number) {
  let best: [number, string] = [Infinity, ""]
  for (const p of around(lat, lng)) {
    const d = distanceKm(lat, lng, p.lat, p.lng)
    if (d < best[0]) best = [d, p.country]
  }
  return best[1]
}

const plain = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replaceAll("ı", "i")
function written(): Row[] {
  return readFileSync(new URL("written.txt", import.meta.url), "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => {
    const [country, kind, query, town, lat, lng] = l.split(" | ").map((c) => c.trim())
    const known = around(+lat, +lng).some((p) => p.country === country && distanceKm(+lat, +lng, p.lat, p.lng) <= 25 && [p.name, ...p.aliases].some((n) => plain(n) === plain(town)))
    if (!known) console.warn(`written.txt: GeoNames has no ${town} within 25 km of ${lat},${lng}`)
    return { set: "written", country, kind, query, lat: +lat, lng: +lng, km: 25, source: "written.txt" }
  })
}

/** The hand-written ones are all for tuning. */
export const searches = (held: boolean): Row[] => [
  ...rows.filter((r) => isHeld(r) === held && own.has(r.country)).map(({ group, ...r }): Row => ({ set: "regional", ...r })),
  ...[...cases, ...moreCases()]
    .filter((c) => !c.kind.startsWith("reverse") && heldOutside(c.query) === held)
    .map((c): Row => ({ set: "real", country: c.kind.startsWith("French address") ? "FR" : countryAt(c.truth.lat, c.truth.lng), kind: c.kind, query: c.query, ...c.truth, source: "evals/forward/outside.ts" }))
    .filter((r) => own.has(r.country)),
  ...(held ? [] : written()),
]
