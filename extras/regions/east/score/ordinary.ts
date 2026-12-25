// node extras/regions/east/score/ordinary.ts <forward package> <east .bin> [dev]
//
// Searches that aren't about reading an address: the tuning halves of bench/outside.ts and bench/blanks.ts. Lists every row where the module
// says anything. With `dev`, the dev benchmark too, but only to look for rows that get worse: the module knows the names that dev holds out.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { cases, isHeld, moreCases } from "../../../../bench/cases.ts"
import { fold } from "../../../../bench/noise.ts"
import { distanceKm } from "../../../../bench/places.ts"
import { beside, settle } from "./beside.ts"

const [dir, bin, dev] = process.argv.slice(2)
const both = await beside(dir, bin)
type Row = { set: string; kind: string; query: string; lat?: number; lng?: number; km: number }
const read = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), "utf8")
// The same half as in bench/blanks.ts.
const isHeldBlank = (text: string) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 1
const rows: Row[] = [...cases, ...moreCases()].filter((c) => !isHeld(c.query) && !c.kind.startsWith("reverse")).map((c) => ({ set: "outside", kind: c.kind, query: c.query, ...c.truth }))
for (const file of ["bench/blanks.json", "bench/blanks-more.json"]) {
  const { nonplaces, places } = JSON.parse(read(file))
  for (const { type, text } of nonplaces) if (!isHeldBlank(text)) rows.push({ set: "not a place", kind: type, query: text, km: 0 })
  for (const { type, text, lat, lng } of places) if (!isHeldBlank(text)) rows.push({ set: "real place", kind: type, query: text, lat, lng, km: 25 })
}
if (dev) for (const line of read("data/bench/dev.jsonl").trimEnd().split("\n")) { const r = JSON.parse(line); rows.push({ set: `dev ${r.kind}`, kind: r.kind, query: r.query, lat: r.lat, lng: r.lng, km: 25 }) }

for (const set of new Set(rows.map((r) => r.set))) {
  const of = rows.filter((r) => r.set === set)
  let better = 0, worse = 0, said = 0, taken = 0
  const lines: string[] = []
  for (const r of of) {
    const own = both.regions.read(r.query)[0]
    if (!own) continue
    said++
    const hit = both.alone(r.query), chosen = settle(own, hit)
    if (chosen === own) taken++
    const right = (h: typeof hit) => (r.lat === undefined ? !h : !!h && distanceKm(h.lat, h.lng, r.lat, r.lng!) <= r.km)
    const [before, after] = [right(hit), right(chosen)]
    if (after && !before) better++
    if (before && !after) worse++
    lines.push(`   ${before === after ? (after ? "both right " : "both wrong ") : after ? "BETTER     " : "WORSE      "} ${r.query} -> ${own.name}, ${own.region}, ${own.country} ${own.confidence} | ${hit?.name}, ${hit?.country} ${hit?.confidence.toFixed(2)}`)
  }
  console.log(`${set}: ${of.length} searches, the module says something on ${said} and is taken on ${taken}. ${better} better, ${worse} worse`)
  for (const l of set.startsWith("dev") ? lines.filter((l) => /WORSE/.test(l)).slice(0, 40) : lines) console.log(l)
}
