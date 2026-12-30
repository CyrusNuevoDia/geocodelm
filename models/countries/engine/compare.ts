// node models/countries/engine/compare.ts <folder of packs> <package>... [country=<ISO>]
//
// The packs, each told the country, against packages for the whole world on the same tuning searches. Those can't be told, so they are asked twice:
// the text as it is, and with the country's name behind it. The pairs use the second form.
import { distanceKm } from "../../../evals/places.ts"
import { ask } from "../../../evals/ask.ts"
import { exact, percent, wilson } from "../../../evals/stats.ts"
import { isHeld, rows, type Row } from "../../../evals/countries/test/rows.ts"

const [folder, ...packages] = process.argv.slice(2).filter((a) => !a.includes("="))
const only = process.argv.find((a) => a.startsWith("country="))?.slice(8)
process.env.PACKS = folder
const { geocode } = await import("./given.ts")
const tuning = rows.filter((r) => !isHeld(r) && (!only || r.country === only))
type Hit = { lat: number; lng: number } | null | undefined
const right = (r: Row, hit: Hit) => !!hit && distanceKm(hit.lat, hit.lng, r.lat, r.lng) <= r.km
const packs = tuning.map((r) => right(r, geocode(r.query, { country: r.country })))

const names = new Intl.DisplayNames("en", { type: "region" })
const many = new Map<string, number>()
for (const r of tuning) many.set(r.country, (many.get(r.country) ?? 0) + 1)
const groupOf = (r: Row) => (many.get(r.country)! >= 100 ? r.country : `other ${r.group}`)
for (const dir of packages) {
  const answers = async (text: (r: Row) => string) => (await ask<Hit>(dir, tuning.map((r) => ({ kind: "forward", query: text(r) })), undefined, false)).results.map((x, i) => right(tuning[i], x.hit))
  const [bare, told] = [await answers((r) => r.query), await answers((r) => `${r.query}, ${names.of(r.country)}`)]
  console.log(`\n${folder} against ${dir}, tuning searches`)
  console.log(`${"".padEnd(22)}searches   pack  95% range       package  with country   only pack right  only package right   p`)
  for (const group of [...new Set(tuning.map(groupOf)), "all"]) {
    const of = tuning.flatMap((r, i) => (group === "all" || groupOf(r) === group ? [i] : []))
    const share = (list: boolean[]) => percent(of.filter((i) => list[i]).length / of.length).toFixed(1)
    const [a, b] = [of.filter((i) => packs[i] && !told[i]).length, of.filter((i) => !packs[i] && told[i]).length]
    console.log(`${group.padEnd(22)}${String(of.length).padStart(8)}${share(packs).padStart(7)}  ${wilson(of.filter((i) => packs[i]).length, of.length).padEnd(14)}${share(bare).padStart(9)}${share(told).padStart(14)}${String(a).padStart(18)}${String(b).padStart(20)}   ${exact(a, b).toExponential(1)}`)
  }
}
