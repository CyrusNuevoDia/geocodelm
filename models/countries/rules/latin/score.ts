// node models/countries/rules/latin/score.ts <folder of packs> [--misses | --held] [--country=MX]
//
// Scores our packs with the country given, on the regional test (evals/countries/test), the real searches of evals/forward/outside.ts, and the regional ones again with a slip of the fingers in one word.
// Then how the confidence separates right answers from wrong ones, from places of other countries and from what isn't a place.
// Tuning halves, or totals of the held ones. The real addresses have their own scorer: PACKS=<folder> node evals/countries/judge/score.ts models/countries/rules/latin/lab/packs.ts --given
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { cases, isHeld as heldOutside, moreCases } from "../../../../evals/cases.ts"
import { fold, random, typo } from "../../../../evals/noise.ts"
import { distanceKm, loadPlaces } from "../../../../evals/places.ts"
import { bootstrap, meanOfGroups, percent, wilson } from "../../../../evals/stats.ts"
import { isHeld, placeOf, rows as regional } from "../../../../evals/countries/test/rows.ts"
import { openPack, type Pack } from "../../engine/index.ts"
import { OWN } from "./countries.ts"

const args = process.argv.slice(2)
const folder = args.find((a) => !a.startsWith("--")) ?? "models/countries/dist"
const [held, misses] = ["--held", "--misses"].map((f) => args.includes(f))
const only = args.find((a) => a.startsWith("--country="))?.slice(10).split(",") ?? OWN
if (held && misses) throw new Error("the held half is never listed")

type Row = { set: string; country: string; kind: string; query: string; lat: number; lng: number; km: number; source: string }
const own = new Set(only)
const typed: Row[] = regional.filter((r) => isHeld(r) === held).map((r) => ({ ...r, set: "regional" }))

// The real searches don't say their country, so it's that of the nearest town.
const cells = new Map<string, { lat: number; lng: number; country: string }[]>()
for (const p of loadPlaces()) {
  const key = `${Math.floor(p.lat)},${Math.floor(p.lng)}`
  cells.get(key)?.push(p) ?? cells.set(key, [p])
}
function countryAt(lat: number, lng: number) {
  let [far, country] = [Infinity, ""]
  for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1])
    for (const p of cells.get(`${Math.floor(lat) + a},${Math.floor(lng) + b}`) ?? []) {
      const d = distanceKm(lat, lng, p.lat, p.lng)
      if (d < far) [far, country] = [d, p.country]
    }
  return country
}
const real: Row[] = [...cases, ...moreCases()]
  .filter((c) => !c.kind.startsWith("reverse") && heldOutside(c.query) === held)
  .map((c) => ({ set: "real", country: countryAt(c.truth.lat, c.truth.lng), kind: c.kind, query: c.query, ...c.truth, source: "evals/forward/outside.ts" }))

const next = random("packs latin misspelt")
const misspelt = typed.filter((r, i) => own.has(r.country) && (typed.length < 6000 || i % 4 === 0 || !/^(?:MX|BR|ES)$/.test(r.country))).flatMap((r): Row[] => {
  const words = [...r.query.matchAll(/\p{L}{4,}/gu)]
  if (!words.length) return []
  const word = words[Math.floor(next() * words.length)]
  return [{ ...r, set: "misspelt", query: r.query.slice(0, word.index) + typo(word[0], next) + r.query.slice(word.index + word[0].length) }]
})

const packs = new Map<string, Pack>()
const packOf = (country: string) => {
  if (!packs.has(country)) {
    const { buffer, byteOffset, byteLength } = readFileSync(`${folder}/${country}.bin`)
    packs.set(country, openPack(buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer))
  }
  return packs.get(country)!
}
const judged = [...typed, ...real, ...misspelt].filter((r) => own.has(r.country)).map((r) => {
  const hits = packOf(r.country).find(r.query, 5)
  const right = hits.map((h) => distanceKm(h.lat, h.lng, r.lat, r.lng) <= r.km)
  return { ...r, hits, right: !!right[0], listed: right.some(Boolean) }
})

const line = (label: string, of: typeof judged) => {
  const right = of.filter((r) => r.right).length
  console.log(`  ${label.slice(0, 50).padEnd(50)} ${percent(right / of.length).toFixed(1).padStart(5)}%  ${`(${right}/${of.length})`.padEnd(11)} ${wilson(right, of.length).padEnd(13)}  in the first five ${percent(of.filter((r) => r.listed).length / of.length).toFixed(1)}`)
}
console.log(`${folder}, ${held ? "held" : "tuning"} half, country given`)
for (const set of ["regional", "real", "misspelt"]) {
  const of = judged.filter((r) => r.set === set)
  if (!of.length) continue
  console.log(`\n${set}`)
  for (const kind of new Set(of.map((r) => r.kind))) line(kind, of.filter((r) => r.kind === kind))
  const countries = [...new Set(of.map((r) => r.country))].map((c) => of.filter((r) => r.country === c)).sort((a, b) => b.length - a.length)
  for (const rows of countries.filter((r) => r.length >= 10)) line(`in ${rows[0].country}`, rows)
  const few = countries.filter((r) => r.length < 10).flat()
  if (few.length) line(`in ${new Set(few.map((r) => r.country)).size} countries with fewer than 10`, few)
  if (set === "regional") for (const source of new Set(of.map((r) => r.source))) line(`from ${source}`, of.filter((r) => r.source === source))
  line("ALL", of)
  const scored = of.map((r) => ({ group: r.kind, item: placeOf({ ...r, group: "" }), value: +r.right }))
  if (new Set(scored.map((r) => r.group)).size > 1) console.log(`  ${"MEAN OVER KINDS".padEnd(50)} ${percent(meanOfGroups(scored)).toFixed(1).padStart(5)}%  ${"".padEnd(11)} ${bootstrap(scored)}`)
  if (misses) for (const { country, query, hits: [hit], lat, lng, listed, kind } of of.filter((r) => !r.right))
    console.log(`    ${country} [${kind.slice(0, 24)}] ${query} (${lat.toFixed(2)},${lng.toFixed(2)}) -> ${hit ? `${hit.name}, ${hit.region} [${hit.kind}], ${Math.round(distanceKm(hit.lat, hit.lng, lat, lng))} km off, ${hit.confidence.toFixed(2)}` : "nothing"}${listed ? "  LISTED" : ""}`)
}

const every = (list: Row[], count: number) => list.filter((_, i) => i % Math.ceil(list.length / count) === 0)
const foreign = every([...typed, ...real].filter((r) => r.country && !OWN.includes(r.country)), 400).map((r) => r.query)
const blanks: string[] = ["blanks.json", "blanks-more.json"].flatMap((f) => JSON.parse(readFileSync(new URL(`../../../../evals/forward/${f}`, import.meta.url), "utf8")).nonplaces).map((b: { text: string }) => b.text)
  .filter((text) => (createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 1) === held)
const sure = (queries: string[]) => only.filter((c) => ["MX", "BR", "AR", "CO", "PE", "CL", "ES", "PT", "GT", "DO"].includes(c)).flatMap((c) => queries.map((q) => packOf(c).find(q, 1)[0]?.confidence ?? 0))
const above = (of: number[]) => [0.3, 0.5, 0.7, 0.9].map((cut) => percent(of.filter((c) => c >= cut).length / Math.max(1, of.length)).toFixed(1).padStart(6)).join(" ")
console.log("\nshare with a confidence of at least              0.3    0.5    0.7    0.9")
const top = (of: typeof judged) => of.map((r) => r.hits[0]?.confidence ?? 0)
for (const [label, of] of [["right", top(judged.filter((r) => r.right))], ["wrong", top(judged.filter((r) => !r.right))], ["places elsewhere, asked of 10 of our packs", sure(foreign)], ["not a place, asked of 10 of our packs", sure(blanks)]] as const)
  console.log(`  ${`${label} (${of.length})`.padEnd(46)}${above(of)}`)
