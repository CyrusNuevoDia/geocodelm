// node evals/world/services.ts <photon|nominatim> [count=500]   Asks a public service part of the web searches, once, at under one request a second.
// Only searches with a clear right answer, in the order of a hash. Answers stay in datasets/world/services-<name>.json, and a second run goes on from there.
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"
import { distanceKm } from "../places.ts"
import { exact, wilson } from "../stats.ts"
const [name, count = "count=500"] = process.argv.slice(2)
const all = readFileSync("datasets/world/searches-held.jsonl", "utf8").trimEnd().split("\n").map((l, i) => ({ ...JSON.parse(l), i }))
const order = (q: string) => createHash("sha256").update(`services:${q}`).digest("hex")
const rows = all.filter((r) => !r.doubt).sort((a, b) => (order(a.query) < order(b.query) ? -1 : 1)).slice(0, +count.slice(6))
const file = `datasets/world/services-${name}.json`
const saved: Record<string, [number, number] | null> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {}
let failed = 0
for (const r of rows) {
  if (r.query in saved) continue
  const url = name === "photon" ? `https://photon.komoot.io/api/?limit=1&q=${encodeURIComponent(r.query)}` : `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(r.query)}`
  const answer = await fetch(url, { headers: { "User-Agent": "geocoder-benchmark/1.0" }, signal: AbortSignal.timeout(20000) }).catch(() => null)
  if (!answer?.ok) { if (++failed > 5) throw Error(`stopped after ${failed} failures, the last with status ${answer?.status}`); await sleep(10000); continue }
  const body = await answer.json()
  const hit = name === "photon" ? body.features[0]?.geometry.coordinates : body[0] && [+body[0].lon, +body[0].lat]
  saved[r.query] = hit ? [hit[1], hit[0]] : null
  writeFileSync(file, JSON.stringify(saved))
  await sleep(1200)
}
const ours: number[] = JSON.parse(readFileSync("datasets/world/right-searches-final.json", "utf8"))
const asked = rows.filter((r) => r.query in saved)
const theirs = (r: any) => { const h = saved[r.query]; return !!h && distanceKm(h[0], h[1], r.lat, r.lng) <= r.km }
for (const kind of ["all", "town", "point", "region", "country"]) {
  const part = asked.filter((r) => kind === "all" || r.kind === kind), a = part.filter((r) => ours[r.i]).length, b = part.filter(theirs).length
  const onlyA = part.filter((r) => ours[r.i] && !theirs(r)).length, onlyB = part.filter((r) => !ours[r.i] && theirs(r)).length
  console.log(`${kind.padEnd(8)} ${part.length} searches: geocodelm ${a} (${wilson(a, part.length)}), ${name} ${b} (${wilson(b, part.length)}); only one right ${onlyA}:${onlyB}, p ${exact(onlyA, onlyB).toPrecision(2)}`)
}
