// node evals/forward/blanks.ts <contender dir> [--misses | --held] [--against <contender dir>]
//
// Scores text that names no place ("N/A", "asdfgh", "2nd floor"), and real places that look like it ("None, Italy", "Krč").
// The first set is blanks.json, and blanks-more.json adds to it. Half of each is for tuning and can be listed with --misses.
// The other half is only scored, with --held.
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { fold } from "../noise.ts"
import { distanceKm } from "../places.ts"
import { percent, printPairs, wilson, type Pair } from "../stats.ts"

// The same as in score.ts, which can't be imported without running it.
const FORWARD_KM = 25
const FAKES_ALLOWED = 0.05

type Blank = { type: string; text: string; why?: string }
type Town = { type: string; text: string; id: number; place: string; lat: number; lng: number }
type Hit = { lat: number; lng: number; name: string; country: string; confidence: number } | null

const args = process.argv.slice(2)
const [against] = args.includes("--against") ? args.splice(args.indexOf("--against"), 2).slice(1) : []
const [dir, flag] = args
if (!dir || (flag && !["--misses", "--held"].includes(flag))) {
  console.error("usage: node evals/forward/blanks.ts <contender dir> [--misses | --held] [--against <contender dir>]")
  process.exit(2)
}
const read = (path: string) => readFileSync(resolve(import.meta.dirname, path), "utf8")
type Blanks = { nonplaces: Blank[]; places: Town[] }
const first: Blanks = JSON.parse(read("blanks.json"))
const more: Blanks = JSON.parse(read("blanks-more.json"))

// "-" and "???" fold to nothing, so those are hashed as they are.
const isHeld = (text: string) => createHash("sha256").update(`blanks:${fold(text) || text}`).digest()[0] % 2 === 1
const inHalf = ({ text }: { text: string }) => isHeld(text) === (flag === "--held")

const fakes = read("../../datasets/bench/dev.jsonl").trimEnd().split("\n").map((line) => JSON.parse(line)).filter((row) => row.kind === "fake")

async function load(dir: string) {
  const { open } = await import(pathToFileURL(resolve(dir, "dist/index.js")).href)
  const geocoder = await open()
  const confidences = fakes.map(({ query }) => (geocoder.forward(query) as Hit)?.confidence ?? -Infinity).sort((a, b) => b - a)
  const cutoff = confidences[Math.floor(confidences.length * FAKES_ALLOWED)]
  const loaded = {
    cutoff,
    threw: 0,
    above: confidences.filter((c) => c > cutoff).length,
    answer(text: string): Hit {
      try {
        const hit: Hit = geocoder.forward(text)
        return hit && hit.confidence > cutoff ? hit : null
      } catch {
        loaded.threw++
        return null
      }
    },
  }
  return loaded
}
type Loaded = Awaited<ReturnType<typeof load>>

const found = (town: Town, hit: Hit) => hit !== null && distanceKm(town.lat, town.lng, hit.lat, hit.lng) <= FORWARD_KM

function report<T extends { type: string; text: string }>(title: string, geocoder: Loaded, rows: T[], counts: (row: T, hit: Hit) => boolean, missWhen: boolean) {
  const types = new Map<string, { counted: number; total: number; misses: string[] }>()
  for (const row of rows) {
    const tally = types.get(row.type) ?? types.set(row.type, { counted: 0, total: 0, misses: [] }).get(row.type)!
    const hit = geocoder.answer(row.text)
    const counted = counts(row, hit)
    tally.total++
    if (counted) tally.counted++
    if (counted === missWhen) tally.misses.push(`${JSON.stringify(row.text)} -> ${hit ? `${hit.name}, ${hit.country} (${hit.confidence.toFixed(2)})` : "nothing"}`)
  }
  const print = (label: string, counted: number, total: number) =>
    console.log(`  ${label.padEnd(30)} ${percent(counted / total).toFixed(1).padStart(5)}%  ${`(${counted}/${total})`.padEnd(10)} 95% range ${wilson(counted, total)}`)
  console.log(title)
  for (const [type, { counted, total, misses }] of types) {
    print(type, counted, total)
    if (flag === "--misses") for (const miss of misses) console.log(`      ${miss}`)
  }
  const tallies = [...types.values()]
  print("all", tallies.reduce((sum, t) => sum + t.counted, 0), rows.length)
}

const mine = await load(dir)
console.log(`${flag === "--held" ? "held" : "tuning"} half, cut-off ${mine.cutoff}, ${mine.above} of ${fakes.length} dev fakes above it`)
for (const [name, set] of [["first set", first], ["added set", more]] as const) {
  report(`${name}: not a place, but answered (lower is better)`, mine, set.nonplaces.filter(inHalf), (_, hit) => hit !== null, true)
  report(`${name}: real place, found within ${FORWARD_KM} km (higher is better)`, mine, set.places.filter(inHalf), found, false)
}
if (mine.threw) console.log(`${mine.threw} texts made the package throw, counted as no answer`)

if (against) {
  const other = await load(against)
  const pairs = [first, more].flatMap((set): Pair[] => [
    ...set.nonplaces.filter(inHalf).map((r) => ({ kind: "not a place", item: r.text, first: !mine.answer(r.text), second: !other.answer(r.text) })),
    ...set.places.filter(inHalf).map((r) => ({ kind: "real place", item: r.text, first: found(r, mine.answer(r.text)), second: found(r, other.answer(r.text)) })),
  ])
  printPairs(pairs, [dir, against])
}
