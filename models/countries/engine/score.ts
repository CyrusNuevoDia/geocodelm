// node models/countries/engine/score.ts [packs=datasets/packs/engine/dist] [group=<name>] [country=<ISO>] [--misses] [--sources]
// Scores packs on the tuning half of extras/regions/test, each search asked of its own country's pack.
import { existsSync, readFileSync } from "node:fs"
import { distanceKm } from "../../../evals/places.ts"
import { bootstrap, meanOfGroups, percent, wilson } from "../../../evals/stats.ts"
import { isHeld, placeOf, rows } from "../../../evals/countries/test/regional/rows.ts"
import { openPack, type Found, type Pack } from "./index.ts"

const option = (name: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1)
const folder = option("packs") ?? "datasets/packs/engine/dist"
const packs = new Map<string, Pack | null>()
const opened: number[] = []
const packOf = (country: string) => {
  if (packs.has(country)) return packs.get(country)
  const path = `${folder}/${country}.bin`
  if (!existsSync(path)) return packs.set(country, null).get(country)
  const { buffer, byteOffset, byteLength } = readFileSync(path)
  const bytes = buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer
  const began = performance.now()
  const pack = openPack(bytes)
  opened.push(performance.now() - began)
  return packs.set(country, pack).get(country)
}

const times: number[] = []
const judged = rows
  .filter((r) => !isHeld(r) && (!option("group") || r.group === option("group")) && (!option("country") || r.country === option("country")))
  .flatMap((row) => {
    const pack = packOf(row.country)
    if (!pack) return []
    const began = performance.now()
    const hits = pack.find(row.query)
    times.push(performance.now() - began)
    const right = hits.map((h) => distanceKm(h.lat, h.lng, row.lat, row.lng) <= row.km)
    return [{ ...row, hits, right: !!right[0], among: right.some(Boolean) }]
  })
const missing = [...packs].filter(([, p]) => !p).map(([c]) => c)
if (missing.length) console.log(`no pack for ${missing.join(" ")}: their searches are left out`)

const show = (h?: Found) => (h ? `${[h.name, h.region].filter(Boolean).join(", ")} [${h.kind} ${h.lat},${h.lng} sure ${h.confidence} covered ${h.covered}]` : "nothing")
function line(label: string, of: typeof judged) {
  const right = of.filter((r) => r.right).length
  console.log(`  ${label.slice(0, 48).padEnd(50)}${percent(right / of.length).toFixed(1).padStart(6)}%  ${`(${right}/${of.length})`.padEnd(12)}${wilson(right, of.length).padEnd(15)} among five ${percent(of.filter((r) => r.among).length / of.length).toFixed(1)}`)
}
for (const group of new Set(judged.map((r) => r.group))) {
  const of = judged.filter((r) => r.group === group)
  console.log(`\n${group}`)
  for (const kind of new Set(of.map((r) => r.kind))) {
    const these = of.filter((r) => r.kind === kind)
    line(kind, these)
    if (process.argv.includes("--misses")) for (const r of these.filter((r) => !r.right)) console.log(`      ${r.query} (${r.country} ${r.lat.toFixed(2)},${r.lng.toFixed(2)}) -> ${show(r.hits[0])}${r.among ? `  | right: ${show(r.hits.find((h) => distanceKm(h.lat, h.lng, r.lat, r.lng) <= r.km))}` : ""}`)
  }
  if (process.argv.includes("--sources")) for (const source of new Set(of.map((r) => r.source))) line(`source: ${source}`, of.filter((r) => r.source === source))
  const scored = of.map((r) => ({ group: r.kind, item: placeOf(r), value: +r.right }))
  console.log(`  ${"mean over kinds".padEnd(50)}${percent(meanOfGroups(scored)).toFixed(1).padStart(6)}%  ${"".padEnd(12)}${bootstrap(scored)}`)
}
const middle = (list: number[], share = 0.5) => list.sort((a, b) => a - b)[Math.floor(share * (list.length - 1))]?.toFixed(2)
console.log(`\nopening a pack: ${middle(opened)} ms at the median, ${middle(opened, 1)} at most. A search: ${middle(times)} ms at the median, ${middle(times, 0.95)} at 95%, ${middle(times, 1)} at most.`)
