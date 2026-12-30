// The tuning halves of everything score.ts uses, for fitting.
import { readFileSync } from "node:fs"
import { cases, isHeld as isHeldOutside, moreCases } from "../../../../../evals/cases.ts"
import { random, typo } from "../../../../../evals/noise.ts"
import { isHeld, rows } from "../../../../../evals/countries/test/regional/rows.ts"
import { rows as moreRows } from "../../../../../evals/countries/test/rows.ts"

export type Row = { country: string; test: string; kind: string; query: string; lat: number; lng: number; km: number; source?: string }
/** China and Japan from evals/countries/test, without the rows of extras/regions/test. */
export function largeRows(held = false): Row[] {
  const known = new Set(rows.map((r) => r.country + r.query))
  return moreRows.filter((r) => /^(CN|JP)$/.test(r.country) && isHeld(r) === held && !known.has(r.country + r.query)).map((r) => ({ ...r, test: "large" }))
}
/** `held` gives the other half, for the one final score. */
export function tuningRows(countries: string[], held = false, seed = "asia:misspelt", copies = 2): Row[] {
  const regional: Row[] = rows.filter((r) => countries.includes(r.country) && isHeld(r) === held).map((r) => ({ ...r, test: "regional" }))
  const korea: Row[] = readFileSync(new URL("../test/korea.txt", import.meta.url), "utf8").split("\n").flatMap((l, i) => {
    if (!l || l[0] === "#" || !countries.includes("KR") || (i % 2 === 1) !== held) return []
    const [kind, query, lat, lng] = l.split(" | ")
    return [{ country: "KR", test: "regional", kind, query, lat: +lat, lng: +lng, km: 25, source: "written from memory" }]
  })
  const cities = readFileSync("datasets/geonames/cities500.txt", "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")).map((f) => ({ lat: +f[4], lng: +f[5], country: f[8] }))
  const countryAt = (lat: number, lng: number) => { let best = Infinity, country = ""; for (const c of cities) { const d = Math.abs(c.lat - lat) + Math.abs(c.lng - lng); if (d < best) { best = d; country = c.country } } return country }
  const outside: Row[] = [...cases, ...moreCases()].filter((c) => !c.kind.startsWith("reverse") && isHeldOutside(c.query) === held).flatMap((c) => {
    if (!(c.truth.lat > 15 && c.truth.lat < 55 && c.truth.lng > 72 && c.truth.lng < 150)) return []
    const country = countryAt(c.truth.lat, c.truth.lng)
    return countries.includes(country) ? [{ country, test: "outside", kind: c.kind, query: c.query, ...c.truth }] : []
  })
  const next = random(seed)
  const written = [...regional, ...korea]
  const misspelt: Row[] = written.flatMap((r) => Array.from({ length: copies }, () => ({ ...r, test: "misspelt", kind: /[a-z]{3}/i.test(r.query) ? "misspelt, Latin letters" : "misspelt, own script", query: typo(r.query, next) })))
  return [...written, ...misspelt, ...outside]
}
