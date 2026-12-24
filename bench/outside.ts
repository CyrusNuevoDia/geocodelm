// node bench/outside.ts <contender dir> [--misses | --held]
//
// Scores the searches in cases.ts. Half are for tuning and can be listed with --misses. The other half is only scored, with --held.
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { cases, isHeld, skipped, truthFor, type Truth } from "./cases.ts"
import { distanceKm } from "./places.ts"

const [dir, flag] = process.argv.slice(2)
if (!dir) {
  console.error("usage: node bench/outside.ts <contender dir> [--misses | --held]")
  process.exit(2)
}
const { open } = await import(pathToFileURL(resolve(dir, "dist/index.js")).href)
const geocoder = await open()
const answers = (kind: string) => typeof (kind.startsWith("reverse") ? geocoder.reverse : geocoder.forward) === "function"
const half = cases.filter((c) => isHeld(c.query) === (flag === "--held") && answers(c.kind))
const near = (hit: { lat: number; lng: number } | null, t: Truth) => hit !== null && distanceKm(hit.lat, hit.lng, t.lat, t.lng) <= t.km

const kinds = new Map<string, { right: number; total: number; misses: string[] }>()
for (const { kind, query, truth } of half) {
  const tally = kinds.get(kind) ?? kinds.set(kind, { right: 0, total: 0, misses: [] }).get(kind)!
  const reverse = kind.startsWith("reverse")
  // Inside a big city the nearest suburb is close by, so a reverse answer also has to name the right city.
  const hit = reverse ? geocoder.reverse(...query.split(",").map(Number)) : geocoder.forward(query)
  const city = reverse && hit ? truthFor(hit.city ?? hit.name, hit.country) : undefined
  const right = reverse ? !!city && city.lat === truth.lat && city.lng === truth.lng : near(hit, truth)
  tally.total++
  if (right) tally.right++
  else tally.misses.push(`${query} -> ${hit ? `${hit.city ?? hit.name}, ${hit.region}, ${hit.country}` : "nothing"}`)
}

console.log(`${half.length} of ${cases.length} searches, ${skipped} skipped because they aren't about a city we can locate`)
for (const [kind, { right, total, misses }] of kinds) {
  console.log(`${kind.padEnd(24)} ${((100 * right) / total).toFixed(1).padStart(5)}%  (${right}/${total})`)
  if (flag === "--misses") for (const miss of misses) console.log(`    ${miss}`)
}
