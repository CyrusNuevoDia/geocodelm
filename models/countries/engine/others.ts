// node models/countries/engine/others.ts <ISO>... [packs=models/countries/dist] : countries without an engineer, on the tuning searches of evals/forward/, country given
// Its "reverse" rows are left out: they are coordinates. datasets/bench/dev.jsonl is made from GeoNames, like the packs. The real searches of evals/cases.ts aren't, but few are in these countries.
import { readFileSync } from "node:fs"
import { cases, isHeld, moreCases } from "../../../evals/cases.ts"
import { distanceKm, loadPlaces } from "../../../evals/places.ts"
import { percent, wilson } from "../../../evals/stats.ts"

const wanted = new Set(process.argv.slice(2).filter((a) => !a.includes("=")))
process.env.PACKS = process.argv.find((a) => a.startsWith("packs="))?.slice(6) ?? "models/countries/dist"
const { geocode } = await import("./given.ts")
const cells = new Map<string, { lat: number; lng: number; country: string }[]>()
for (const p of loadPlaces()) { const at = `${Math.round(p.lat)},${Math.round(p.lng)}`; cells.get(at)?.push(p) ?? cells.set(at, [p]) }
/** The country of the nearest town, because the rows don't name one. */
const countryAt = (lat: number, lng: number) => {
  let best = { far: Infinity, country: "" }
  for (const y of [-1, 0, 1]) for (const x of [-1, 0, 1]) for (const p of cells.get(`${Math.round(lat) + y},${Math.round(lng) + x}`) ?? []) {
    const far = distanceKm(lat, lng, p.lat, p.lng)
    if (far < best.far) best = { far, country: p.country }
  }
  return best.country
}
const made = readFileSync("datasets/bench/dev.jsonl", "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => Number.isFinite(r.lat) && r.query && r.kind !== "reverse").map((r) => ({ set: `made from GeoNames: ${r.kind}`, query: r.query as string, lat: r.lat as number, lng: r.lng as number, km: 25 }))
const real = [...cases, ...moreCases()].filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse")).map((c) => ({ set: "real searches", query: c.query, ...c.truth }))
const asked = [...made, ...real].map((r) => ({ ...r, country: countryAt(r.lat, r.lng) })).filter((r) => wanted.has(r.country))
const scored = asked.map((r) => { const hit = geocode(r.query, { country: r.country }); return { ...r, hit, right: !!hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= r.km } })
const line = (label: string, of: typeof scored) => { const n = of.filter((r) => r.right).length; console.log(`${label.padEnd(44)}${percent(n / of.length).toFixed(1).padStart(6)}  (${n}/${of.length})  ${wilson(n, of.length)}`) }
for (const set of new Set(scored.map((r) => r.set))) line(set, scored.filter((r) => r.set === set))
const by = [...wanted].map((c) => ({ c, of: scored.filter((r) => r.country === c) })).filter((x) => x.of.length >= 40)
console.log(`\n${new Set(scored.map((r) => r.country)).size} countries asked about; those with 40 searches or more, all kinds together:`)
for (const { c, of } of by.sort((a, b) => a.of.filter((r) => r.right).length / a.of.length - b.of.filter((r) => r.right).length / b.of.length)) line(c, of)
console.log("\nmisses:")
for (const r of scored.filter((r) => !r.right).slice(0, 40)) console.log(`  ${r.set.slice(0, 26)} | ${r.query} (${r.country}) -> ${r.hit ? `${r.hit.name}, ${r.hit.region} ${r.hit.confidence}` : "nothing"}`)
