// node evals/forward/outside.ts <contender dir> [--misses | --held] [--against <contender dir>] [processes=<n>]
//
// Scores the real searches in cases.ts: the first 953, then those together with the 15,078 that more.ts added.
// Half are for tuning and can be listed with --misses. The other half is only scored, with --held.
//
// The headline is the mean over kinds, so that 10,000 French addresses and airports don't drown the rest. Three kinds stay out of it:
// reverse searches (the other direction), regions (too few to say anything) and addresses with a postcode but no town.
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { ALL_CORES, ask } from "../ask.ts"
import { cases, isHeld, moreCases, skipped, truthFor, type Case } from "../cases.ts"
import { distanceKm } from "../places.ts"
import { bootstrap, meanOfGroups, percent, printPairs, wilson, type Scored } from "../stats.ts"

const ASIDE = ["reverse to city", "region", "French address, postcode only"]

type Hit = { lat: number; lng: number; name: string; city?: string; region: string; country: string } | null
type Judged = Case & { first: boolean; hit: Hit; right: boolean }

const args = process.argv.slice(2)
const [against] = args.includes("--against") ? args.splice(args.indexOf("--against"), 2).slice(1) : []
const processes = +(args.find((a) => a.startsWith("processes="))?.split("=")[1] ?? ALL_CORES)
const [dir, flag] = args.filter((a) => !a.startsWith("processes="))
if (!dir || (flag && !["--misses", "--held"].includes(flag))) {
  console.error("usage: node evals/forward/outside.ts <contender dir> [--misses | --held] [--against <contender dir>] [processes=<n>]")
  process.exit(2)
}

const isReverse = (c: Case) => c.kind.startsWith("reverse")
const half = [...cases.map((c) => ({ ...c, first: true })), ...moreCases().map((c) => ({ ...c, first: false }))].filter((c) => isHeld(c.query) === (flag === "--held"))

function judge(c: Case, hit: Hit) {
  if (!hit) return false
  if (!isReverse(c)) return distanceKm(hit.lat, hit.lng, c.truth.lat, c.truth.lng) <= c.truth.km
  // Inside a big city the nearest suburb is close by, so a reverse answer also has to name the right city.
  const city = truthFor(hit.city ?? hit.name, hit.country)
  return !!city && city.lat === c.truth.lat && city.lng === c.truth.lng
}

async function run(dir: string): Promise<Judged[]> {
  // Photon and Nominatim are replayed from saved answers (see services.ts), and weren't asked everything.
  const saved = existsSync(resolve(dir, "answers.json"))
  const { results } = await ask<Hit>(dir, half.map((c) => ({ kind: isReverse(c) ? "reverse" : c.kind, query: c.query })), processes, false)
  return half
    .map((c, i) => ({ ...c, ...results[i], hit: results[i].hit ?? null, skip: results[i].skipped || (saved && results[i].hit === undefined) }))
    .filter((c) => !c.skip)
    .map((c) => ({ ...c, right: judge(c, c.hit) }))
}

const scored = (rows: Judged[], value = (r: Judged) => +r.right): Scored[] =>
  rows.filter((r) => !ASIDE.includes(r.kind)).map((r) => ({ group: r.kind, item: r.query, value: value(r) }))

function report(title: string, rows: Judged[], misses: boolean) {
  if (!rows.length) return
  const line = (label: string, of: Judged[]) => {
    const right = of.filter((r) => r.right).length
    console.log(`  ${label.padEnd(31)} ${percent(right / of.length).toFixed(1).padStart(5)}%  ${`(${right}/${of.length})`.padEnd(12)} 95% range ${wilson(right, of.length)}`)
  }
  console.log(title)
  for (const kind of new Set(rows.map((r) => r.kind))) {
    const of = rows.filter((r) => r.kind === kind)
    line(kind + (ASIDE.includes(kind) ? " *" : ""), of)
    if (misses) for (const { query, hit } of of.filter((r) => !r.right)) console.log(`      ${query} -> ${hit ? `${hit.city ?? hit.name}, ${hit.region}, ${hit.country}` : "nothing"}`)
  }
  const forward = rows.filter((r) => !isReverse(r))
  if (!forward.length) return
  line("all forward searches", forward)
  console.log(`  mean over kinds, without *      ${percent(meanOfGroups(scored(forward))).toFixed(1).padStart(5)}%  ${"".padEnd(12)} 95% range ${bootstrap(scored(forward))}`)
}

const rows = await run(dir)
console.log(`${flag === "--held" ? "held" : "tuning"} half, ${rows.length} searches (${skipped} more in the first set aren't about a city we can locate)`)
report("The first 953", rows.filter((r) => r.first), flag === "--misses")
report("All, with the new ones", rows, false)
if (flag === "--misses") report("The new ones", rows.filter((r) => !r.first), true)

if (against) {
  const other = new Map((await run(against)).map((r) => [`${r.kind}|${r.query}`, r.right]))
  const both = rows.filter((r) => other.has(`${r.kind}|${r.query}`))
  const second = (r: Judged) => other.get(`${r.kind}|${r.query}`)!
  const pairs = (of: Judged[]) => of.map((r) => ({ kind: r.kind, item: r.query, first: r.right, second: second(r) }))
  console.log(`\n${both.length} searches that both were asked, right: ${both.filter((r) => r.right).length} and ${both.filter(second).length}. The first 953:`)
  printPairs(pairs(both.filter((r) => r.first)), [dir, against])
  console.log("All, with the new ones:")
  printPairs(pairs(both), [dir, against])
  const lead = scored(both, (r) => +r.right - +second(r))
  if (lead.length) console.log(`mean over kinds, first minus second: ${percent(meanOfGroups(lead))}, 95% range ${bootstrap(lead)}`)
}
