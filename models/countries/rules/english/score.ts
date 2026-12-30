// node models/countries/rules/english/score.ts <folder of packs> [US,CA,...] [--misses[=<kind>]] [--held]
//
// Scores one pack at a time with its country given: the regional searches, the real searches (evals/cases.ts), both again with a slip of
// the fingers, and searches that name no place in that country, which should get a low confidence. Tuning half, or totals of the held half.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import type { Found } from "../../engine/index.ts"
import { packIn } from "./given.ts"
import { searches } from "./searches.ts"
import { fold, random, typo } from "../../../../evals/noise.ts"
import { distanceKm } from "../../../../evals/places.ts"
import { bootstrap, meanOfGroups, percent, wilson } from "../../../../evals/stats.ts"
import { placeOf } from "../../../../evals/countries/test/regional/rows.ts"

const ROOT = new URL("../../../../", import.meta.url)
const args = process.argv.slice(2)
const [from = "models/countries/dist", which = "AU,CA,GB,IE,NZ,US"] = args.filter((a) => !a.startsWith("--"))
const held = args.includes("--held")
const misses = args.find((a) => a.startsWith("--misses"))
const only = misses?.split("=")[1]
if (held && misses) throw new Error("the held half is never listed")

const rows = searches(held)

const blanks = ["blanks.json", "blanks-more.json"].flatMap((f) => JSON.parse(readFileSync(new URL(`evals/forward/${f}`, ROOT), "utf8")).nonplaces)
  .filter((b: { text: string }) => (createHash("sha256").update(`blanks:${fold(b.text) || b.text}`).digest()[0] % 2 === 1) === held)

const slip = (query: string) => typo(query, random(`english:${query}`))
const sure = (list: Found[]) => list[0]?.confidence ?? 0

for (const country of which.split(",")) {
  const pack = packIn(country, from)
  const find = (text: string) => pack.find(text, 5)
  const mine = rows.filter((r) => r.country === country)
  const began = performance.now()
  const judged = [...mine, ...mine.map((r) => ({ ...r, set: `${r.set}, misspelt`, query: slip(r.query) }))].map((r) => {
    const list = find(r.query)
    const right = !!list[0] && distanceKm(list[0].lat, list[0].lng, r.lat, r.lng) <= r.km
    const listed = list.some((f) => distanceKm(f.lat, f.lng, r.lat, r.lng) <= r.km)
    return { ...r, list, right, listed }
  })
  const took = (performance.now() - began) / Math.max(1, judged.length)
  console.log(`\n${country}, ${held ? "held" : "tuning"} half, country given, ${from}. ${took.toFixed(2)} ms a search`)
  const line = (label: string, of: typeof judged) => {
    if (!of.length) return
    const right = of.filter((r) => r.right).length
    console.log(`  ${label.slice(0, 50).padEnd(50)} ${percent(right / of.length).toFixed(1).padStart(5)}%  ${`(${right}/${of.length})`.padEnd(11)} ${wilson(right, of.length).padEnd(13)}  in the first five ${percent(of.filter((r) => r.listed).length / of.length)}`)
  }
  for (const set of new Set(judged.map((r) => r.set))) {
    const of = judged.filter((r) => r.set === set)
    console.log(` ${set}`)
    for (const kind of new Set(of.map((r) => r.kind))) {
      const these = of.filter((r) => r.kind === kind)
      if (!set.endsWith("misspelt")) line(kind, these)
      if (misses && (!only || `${set} ${kind}`.includes(only)))
        for (const { query, list: [hit], lat, lng, listed, source } of these.filter((r) => !r.right))
          console.log(`      ${query} (${lat.toFixed(2)},${lng.toFixed(2)}, ${source}) -> ${hit ? `${hit.name}, ${hit.region} [${hit.kind}], ${Math.round(distanceKm(hit.lat, hit.lng, lat, lng))} km off, ${hit.confidence.toFixed(2)}` : "nothing"}${listed ? "  LISTED" : ""}`)
    }
    if (set === "regional" && new Set(of.map((r) => r.source)).size > 1) for (const source of new Set(of.map((r) => r.source))) line(`from ${source}`, of.filter((r) => r.source === source))
    line("ALL", of)
    const scored = of.map((r) => ({ group: r.kind, item: placeOf({ ...r, group: "" }), value: +r.right }))
    if (of.length >= 10) console.log(`  ${"MEAN OVER KINDS".padEnd(50)} ${percent(meanOfGroups(scored)).toFixed(1).padStart(5)}%  ${"".padEnd(11)} ${bootstrap(scored)}`)
  }

  // How well the confidence separates right answers from wrong ones, and from searches that have nothing to do with this country.
  const elsewhere = rows.filter((r) => r.country && r.country !== country).sort((a, b) => (fold(a.query) < fold(b.query) ? -1 : 1)).filter((_, i, all) => i % Math.ceil(all.length / 1500) === 0).map((r) => ({ query: r.query, find: find(r.query) }))
  const nothing = blanks.map((b: { text: string }) => ({ query: b.text, find: find(b.text) }))
  const above = (of: number[], cut: number) => percent(of.filter((c) => c >= cut).length / Math.max(1, of.length)).toFixed(1).padStart(6)
  const right = judged.filter((r) => r.right).map((r) => sure(r.list)), wrong = judged.filter((r) => !r.right).map((r) => sure(r.list))
  console.log(" share with a confidence of at least      0.3    0.5    0.7    0.9")
  for (const [label, of] of [[`right (${right.length})`, right], [`wrong (${wrong.length})`, wrong], [`places of other countries (${elsewhere.length})`, elsewhere.map((r) => sure(r.find))], [`not a place (${nothing.length})`, nothing.map((r) => sure(r.find))]] as const)
    console.log(`  ${label.padEnd(38)}${[0.3, 0.5, 0.7, 0.9].map((c) => above(of, c)).join(" ")}`)
  if (misses && (!only || only === "elsewhere")) for (const r of [...elsewhere, ...nothing].filter((r) => sure(r.find) >= 0.7).slice(0, 60)) console.log(`      ${JSON.stringify(r.query).slice(0, 90)} -> ${r.find[0].name}, ${r.find[0].region} [${r.find[0].kind}] ${r.find[0].confidence.toFixed(2)}`)
}
