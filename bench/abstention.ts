// node bench/abstention.ts <module-or-dir> [--held | --misses] [--given] [--min-confidence=X]
import { createHash } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { fold } from "./noise.ts"
import { distanceKm } from "./places.ts"
import { percent, wilson } from "./stats.ts"

const [target, ...flags] = process.argv.slice(2)
const held = flags.includes("--held")
const misses = flags.includes("--misses")
const given = flags.includes("--given")
const cutoffs = flags.filter((f) => f.startsWith("--min-confidence=")).map((f) => f.slice("--min-confidence=".length))
const minConfidence = cutoffs.length ? Number(cutoffs[0]) : undefined
if (!target || target.startsWith("-") || (held && misses) ||
    flags.some((f) => !["--held", "--given", "--misses"].includes(f) && !f.startsWith("--min-confidence=")) ||
    cutoffs.length > 1 || (minConfidence !== undefined &&
      (!cutoffs[0].trim() || !Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1))) {
  console.error("usage: node bench/abstention.ts <module-or-dir> [--held | --misses] [--given] [--min-confidence=X in 0..1]")
  process.exit(2)
}

const entry = statSync(target).isDirectory()
  ? [resolve(target, "index.js"), resolve(target, "dist/index.js")].find(existsSync)
  : resolve(target)
const revision = entry && statSync(entry).mtimeMs
const { geocode } = entry ? await import(pathToFileURL(entry).href) : {}
if (typeof geocode !== "function") {
  console.error("Expected a module exporting geocode() or a directory containing index.js or dist/index.js")
  process.exit(2)
}

// Keep the input identity and seed identical to blanks.ts, including punctuation-only inputs.
const key = (text) => fold(text) || text
const isHeld = (text) => createHash("sha256").update(`blanks:${key(text)}`).digest()[0] % 2 === 1
const selected = ({ text }) => isHeld(text) === held
const sets = ["blanks", "blanks-more"].map((name) =>
  JSON.parse(readFileSync(new URL(`./${name}.json`, import.meta.url), "utf8")))

const inputs = sets.flatMap((s) => [...s.nonplaces, ...s.places])
const sealed = new Set(inputs.filter((r) => isHeld(r.text)).map((r) => key(r.text)))
const towns = sets.flatMap((s) => s.places)
const ids = (half) => new Set(towns.filter((r) => isHeld(r.text) === half).map((r) => r.id))
const tuningIds = ids(false)
const sealedIds = ids(true)
const sharedIds = tuningIds.intersection(sealedIds)
const sharedInputs = new Set(inputs.filter((r) => !isHeld(r.text) && sealed.has(key(r.text))).map((r) => key(r.text)))
console.log(`blanks.ts split overlap: ${sharedInputs.size} input keys, ${sharedIds.size} GeoNames IDs across different texts`)
if (sharedInputs.size || !tuningIds.difference(sharedIds).isDisjointFrom(sealedIds.difference(sharedIds))) {
  throw Error("Split isolation failed")
}

let belowMinimum = 0
let exceptions = 0
let invalid = 0
async function ask(text, country) {
  const options = { ...(given && { country }), ...(minConfidence !== undefined && { minConfidence }) }
  try {
    const hit = given || minConfidence !== undefined ? await geocode(text, options) : await geocode(text)
    if (hit === null) return null
    if (typeof hit?.name === "string" && typeof hit.country === "string" &&
        Number.isFinite(hit.lat) && Number.isFinite(hit.lng) && Number.isFinite(hit.confidence)) {
      if (minConfidence !== undefined && hit.confidence < minConfidence) belowMinimum++
      return hit
    }
    invalid++
  } catch {
    // Error messages can contain the full held query.
    exceptions++
  }
}

function share(n, total) {
  return `${n}/${total} (${percent(n / total).toFixed(1)}%, Wilson 95% CI ${wilson(n, total)}%)`
}

function report(label, { negatives, positives, found, falseHits }) {
  const bins = [0, 0, 0, 0]
  for (const c of falseHits) bins[c < 0.2 ? 0 : c < 0.5 ? 1 : c <= 0.8 ? 2 : 3]++
  console.log(`${label}   non-places answered ${share(falseHits.length, negatives)}   places within 25 km ${share(found, positives)}`)
  console.log(`  False positive confidence   <0.2: ${bins[0]}   [0.2,0.5): ${bins[1]}   [0.5,0.8]: ${bins[2]}   >0.8: ${bins[3]}`)
}

console.log(held ? "held" : "tuning", given ? "country given (US for negatives)" : "auto",
  minConfidence === undefined ? "shipping default" : `requested minConfidence=${minConfidence}`)
const combined = { negatives: 0, positives: 0, found: 0, falseHits: [] }
let isolatedFound = 0, isolatedTotal = 0
for (const [i, set] of sets.entries()) {
  const negatives = set.nonplaces.filter(selected)
  const positives = set.places.filter(selected)
  const falseHits = []
  let found = 0
  for (const { text } of negatives) {
    const hit = await ask(text, "US")
    if (hit) falseHits.push(hit.confidence)
    if (misses && hit !== null) console.log(JSON.stringify(text), "->", hit ?? "error")
  }
  for (const row of positives) {
    const hit = await ask(row.text, row.place.slice(-2))
    const correct = hit && distanceKm(row.lat, row.lng, hit.lat, hit.lng) <= 25
    if (correct) found++
    else if (misses) console.log(JSON.stringify(row.text), "->", hit === undefined ? "error" : hit)
    if (!sharedIds.has(row.id)) {
      isolatedTotal++
      if (correct) isolatedFound++
    }
  }
  report(i ? "added" : "first", { negatives: negatives.length, positives: positives.length, found, falseHits })
  combined.negatives += negatives.length
  combined.positives += positives.length
  combined.found += found
  combined.falseHits.push(...falseHits)
}
if (statSync(entry).mtimeMs !== revision) throw Error("SDK changed during scoring. Discard this run and retry.")
report("combined", combined)
console.log("Recall excluding shared GeoNames IDs (0 overlap)", share(isolatedFound, isolatedTotal))

if (!held) {
  const spots = ["Audi 80331", "Password 90210", "Client 75008", "1024 MB", "241105", "asdfgh", "N/A", "2024-11-05", "555-0199"]
  // Some requested probes also occur in the sealed half. Never identify those results.
  let answered = 0
  for (const text of spots) {
    const hit = await ask(text, "US")
    if (hit) answered++
    if (misses && hit && !sealed.has(key(text))) console.log("spot", JSON.stringify(text), "->", hit)
  }
  console.log(`Hard negatives answered (separate) ${answered}/${spots.length}`)
}
console.log(`Exceptions ${exceptions}, invalid results ${invalid}`)
if (belowMinimum) console.warn(`SDK returned ${belowMinimum} answers below the requested minimum. Scored as returned.`)
if (exceptions || invalid) process.exitCode = 1
