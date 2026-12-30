// node evals/reverse/reverse.ts <package dir> [dev|held|dev-large|held-large] [--misses] [--against <package dir>] [processes=<n>]
//
// The large sets are ten times as big. Every score comes with its 95% range.
// Scores { reverse(lat, lng) } against the areas that really contain each point in the frozen reverse fixtures.
// An answer is { lat, lng, name, city, region, country, confidence } or null: country is the ISO two-letter code,
// and city is null for "in no town". A package without a city field is scored on its name instead.
// --misses lists wrong dev answers.
import { readdirSync, readFileSync, realpathSync } from "node:fs"
import { resolve } from "node:path"
import { brotliCompressSync } from "node:zlib"
import { ALL_CORES, ask } from "../ask.ts"
import { bootstrap, meanOfGroups, percent as inPercent, printPairs, wilson } from "../stats.ts"

type Truth = {
  sample: "people" | "land" | "town border" | "region border"
  lat: number
  lng: number
  kind: "town" | "rural" | "unmapped"
  country: string[]
  region: string[] | null
  town: { place: number; names: string[] } | null
  near?: string[]
  townKm: number
  regionKm: number
}
type Hit = { name?: string; city?: string | null; region?: string; country?: string } | null
type Row = Truth & { hit: Hit; ms: number }

const args = process.argv.slice(2)
const [against] = args.includes("--against") ? args.splice(args.indexOf("--against"), 2).slice(1) : []
const processes = args.find((a) => a.startsWith("processes="))?.split("=")[1]
const misses = args.includes("--misses")
const [dir, split = "dev"] = args.filter((a) => a !== "--misses" && !a.startsWith("processes="))
if (!dir || !["dev", "held", "dev-large", "held-large"].includes(split) || (misses && split.startsWith("held"))) {
  console.error("usage: node evals/reverse/reverse.ts <package dir> [dev|held|dev-large|held-large] [--misses, dev only] [--against <package dir>] [processes=<n>]")
  process.exit(2)
}
const dist = realpathSync(resolve(dir, "dist"))
const truths: Truth[] = readFileSync(resolve(import.meta.dirname, `../../datasets/reverse/${split}.jsonl`), "utf8")
  .trimEnd()
  .split("\n")
  .map((line) => JSON.parse(line))
async function run(dir: string) {
  const { startup, results } = await ask<Hit>(dir, truths.map(({ lat, lng }) => ({ kind: "reverse", query: `${lat},${lng}` })), +(processes ?? (split.endsWith("large") ? ALL_CORES : 1)))
  if (results[0].skipped) throw Error(`${dir} has no reverse()`)
  return { startup, rows: truths.map((truth, i): Row => ({ ...truth, ...results[i], hit: results[i].hit ?? null })) }
}
const { startup, rows } = await run(dir)

const fold = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
const among = (answer: string | null | undefined, names: string[]) => !!answer && names.some((n) => fold(n) === fold(answer))
const city = (hit: NonNullable<Hit>) => (hit.city === undefined ? hit.name : hit.city)

// Each measure returns undefined for points it doesn't apply to.
const measures: Record<string, (r: Row) => boolean | undefined> = {
  country: (r) => !!r.hit && r.country.includes(r.hit.country ?? ""),
  region: (r) => (r.region ? !!r.hit && among(r.hit.region, r.region) : undefined),
  town: (r) => (r.town ? !!r.hit && among(city(r.hit), r.town.names) : undefined),
  "all three": (r) => (r.town ? !!(measures.country(r) && (measures.region(r) ?? true) && measures.town(r)) : undefined),
  rural: (r) => (r.kind === "rural" ? !!r.hit && (!city(r.hit) || among(city(r.hit), r.near!)) : undefined),
}
const percent = (rs: Row[], measure: (r: Row) => boolean | undefined) => {
  const judged = rs.map(measure).filter((right) => right !== undefined)
  const right = judged.filter(Boolean).length
  return judged.length ? `${inPercent(right / judged.length).toFixed(1)} (${wilson(right, judged.length)})` : undefined
}
const BUCKETS = { "<250 m": [0, 0.25], "250 m-1 km": [0.25, 1], "1-5 km": [1, 5], ">5 km": [5, Infinity] }
const border = { country: "regionKm", region: "regionKm", town: "townKm", "all three": "townKm", rural: "townKm" } as const

const groups: Record<string, (r: Row, measure: keyof typeof border) => boolean> = {
  "by population": (r) => r.sample === "people",
  "by land area": (r) => r.sample === "land",
  "near borders": (r) => r.sample.endsWith("border"),
  ...Object.fromEntries(
    Object.entries(BUCKETS).map(([name, [from, to]]) => [`${name} from border`, (r: Row, m: keyof typeof border) => r[border[m]] >= from && r[border[m]] < to]),
  ),
}
const table = (cell: (rs: Row[], measure: (r: Row) => boolean | undefined) => number | string | undefined) =>
  Object.fromEntries(
    Object.entries(groups).map(([name, belongs]) => [
      name,
      Object.fromEntries(Object.entries(measures).map(([m, measure]) => [m, cell(rows.filter((r) => belongs(r, m as keyof typeof border)), measure) ?? "-"])),
    ]),
  )
const percentile = (values: number[], q: number) => +values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)].toFixed(3)
const kilobytes = readdirSync(dist, { withFileTypes: true, recursive: true })
  .filter((f) => f.isFile())
  .map((f) => readFileSync(resolve(f.parentPath, f.name)))
  .reduce((total, bytes) => total + Math.min(bytes.length, brotliCompressSync(bytes).length), 0)

if (misses)
  for (const r of rows) {
    const wrong = Object.keys(measures).filter((m) => m !== "all three" && measures[m](r) === false)
    if (wrong.length)
      console.log(`${r.lat},${r.lng} wrong ${wrong.join(", ")} | got ${r.hit && [city(r.hit), r.hit.region, r.hit.country].join(", ")} | want ${r.town?.names[0] ?? r.kind}, ${r.region?.join(" = ")}, ${r.country.join(" = ")}`)
  }

// One entry for each point and each of the headline's three measures that applies to it.
const headline = (rows: Row[]) =>
  rows.flatMap((r, i) =>
    r.sample !== "people" ? [] : ["country", "region", "town"].flatMap((m) => (measures[m](r) === undefined ? [] : { group: m, item: `${i}`, value: +measures[m](r)! })),
  )
const mine = headline(rows)
const ms = rows.map((r) => r.ms)
console.log(`${split}: ${Math.round(kilobytes / 1000)} KB, startup ${Math.round(startup)} ms, query p50 ${percentile(ms, 0.5)} ms, p95 ${percentile(ms, 0.95)} ms`)
console.log("percent right (95% range)")
console.table(table(percent))
console.log("points judged")
console.table(table((rs, measure) => rs.filter((r) => measure(r) !== undefined).length))
console.log(`headline (mean of country, region and town by population): ${inPercent(meanOfGroups(mine)).toFixed(1)} (95% range ${bootstrap(mine)})`)

if (against) {
  const other = await run(against)
  const pairs = Object.entries(measures).flatMap(([kind, measure]) =>
    rows.flatMap((r, i) => (measure(r) === undefined ? [] : { kind, item: `${i}`, first: measure(r)!, second: measure(other.rows[i])! })),
  )
  // Not summed over measures: one point counts in several of them.
  printPairs(pairs, [dir, against], false)
  const lead = headline(other.rows).map((r, i) => ({ ...r, value: mine[i].value - r.value }))
  console.log(`headline, first minus second: ${inPercent(meanOfGroups(lead))}, 95% range ${bootstrap(lead)}`)
}
