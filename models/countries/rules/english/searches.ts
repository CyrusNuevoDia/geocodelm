import { existsSync, readFileSync } from "node:fs"
import { cases, isHeld as isHeldCase, moreCases } from "../../../../evals/cases.ts"
import { distanceKm, loadPlaces } from "../../../../evals/places.ts"
import { isHeld as isHeldRow, rows as regional } from "../../../../evals/countries/test/regional/rows.ts"

export type Search = { country: string; set: string; kind: string; source: string; query: string; lat: number; lng: number; km: number }

const grid = new Map<string, { lat: number; lng: number; country: string }[]>()
for (const p of loadPlaces()) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
  const cell = `${Math.floor(p.lat * 2) + a},${Math.floor(p.lng * 2) + b}`
  grid.get(cell)?.push(p) ?? grid.set(cell, [p])
}
/** The country of the nearest town, for searches whose source doesn't say. */
function countryAt(lat: number, lng: number) {
  let best = "", far = Infinity
  for (const p of grid.get(`${Math.floor(lat * 2)},${Math.floor(lng * 2)}`) ?? []) {
    const d = distanceKm(lat, lng, p.lat, p.lng)
    if (d < far) [best, far] = [p.country, d]
  }
  return best
}

/** One half of every search with an answer: the regional ones, those of evals/countries/test, and the real ones of evals/cases.ts. */
export function searches(held: boolean): Search[] {
  const made = ["usa", "more-west", "more-east"].map((name) => new URL(`../../../../evals/countries/test/${name}.jsonl`, import.meta.url)).filter((file) => existsSync(file))
    .flatMap((file) => readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)))
  const known = new Set(regional.map((r) => `${r.country} ${r.query}`))
  return [
    ...[...regional, ...made.filter((r) => !known.has(`${r.country} ${r.query}`))].filter((r) => isHeldRow(r) === held).map((r) => ({ ...r, set: "regional" })),
    ...[...cases, ...moreCases()].filter((c) => isHeldCase(c.query) === held && !c.kind.startsWith("reverse"))
      .map((c) => ({ country: countryAt(c.truth.lat, c.truth.lng), set: "real searches", kind: c.kind, source: "outside", query: c.query, ...c.truth })),
  ]
}
