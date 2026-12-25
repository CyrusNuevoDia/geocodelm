// node reverse/final/test/score.ts <package folder> [--held] [--misses, tuning only] [--against <package folder>] [processes=<n>]
//
// The regional reverse test: China, Japan, Australia, Canada, Latin America and Europe by country, and tiny areas everywhere.
// Its points are data/regions/test on the volume, made by lists.ts, points.py and counties.ts, with the hashes in frozen.sha256.
// points.py says what the three sets are. A town answer in the lists set is one of four things:
//   right   it names the municipality or the village itself, in any script and with or without its word for "town"
//   wrong   it names something else
//   silent  it says the point is in no town
//   apart   it can't be judged: a neighbouring village of the same municipality, the level above it, or a name GeoNames
//           doesn't have (in China, any township or village: see counties.ts). Not counted in the percentage, and shown beside it.
// "Outlines" is what Overture's own polygons score on the lists set. A map drawn from them can't be expected to do better.
import { readdirSync, readFileSync, realpathSync } from "node:fs"
import { resolve } from "node:path"
import { brotliCompressSync } from "node:zlib"
import { ask } from "../../../bench/ask.ts"
import { bootstrap, exact, meanOfGroups, percent, type Scored } from "../../../bench/stats.ts"
import { COUNTRIES, GROUPS } from "./countries.ts"
import { keys } from "./names.ts"

type Hit = { name?: string; city?: string | null; region?: string; country?: string; lat?: number; lng?: number } | null
type Verdict = "right" | "wrong" | "silent" | "apart" | undefined
type Row = {
  set: "areas" | "lists" | "tiny"
  type: string
  place: string
  lat: number
  lng: number
  kind: "town" | "rural" | "unmapped"
  country: string[]
  region: string[] | null
  town: { names: string[] } | null
  near?: string[]
  said?: { source: string; name: string; municipality: string | null; region: string[] | null; town: string[] | null; also: string[] }
}

const args = process.argv.slice(2)
const [against] = args.includes("--against") ? args.splice(args.indexOf("--against"), 2).slice(1) : []
const processes = +(args.find((a) => a.startsWith("processes="))?.split("=")[1] ?? 4)
const [held, misses] = ["--held", "--misses"].map((flag) => args.includes(flag))
const [dir] = args.filter((a) => !a.startsWith("--") && !a.startsWith("processes="))
if (!dir || (held && misses)) {
  console.error("usage: node reverse/final/test/score.ts <package folder> [--held] [--misses, tuning only] [--against <package folder>] [processes=<n>]")
  process.exit(2)
}
const data = resolve(import.meta.dirname, "../../../data/regions/test")
const rows: Row[] = readFileSync(`${data}/${held ? "held" : "tuning"}.jsonl`, "utf8").trimEnd().split("\n").map((line) => JSON.parse(line))
const known = Object.fromEntries(
  Object.entries(JSON.parse(readFileSync(`${data}/names.json`, "utf8")) as Record<string, { towns: string[]; regions: string[][] }>).map(([country, n]) => [country, { towns: new Set(n.towns), regions: new Set(n.regions.flat()) }]),
)

known.CN.towns = new Set(JSON.parse(readFileSync(`${data}/counties.json`, "utf8"))) // see counties.ts

const seen = new Map<string, string[]>()
const forms = (name: string) => seen.get(name) ?? seen.set(name, keys(name)).get(name)!
const among = (answer: string, names: string[]) => forms(answer).some((k) => names.some((n) => forms(n).includes(k)))
const listed = (answers: string[], list: string[]) => answers.some((answer) => forms(answer).some((k) => list.includes(k)))
const km = (a: number, b: number, c: number, d: number) => {
  const r = Math.PI / 180
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2
  return 12742 * Math.asin(Math.sqrt(h))
}
const yes = (right: boolean): Verdict => (right ? "right" : "wrong")

// `cities` is one name for a package, and every accepted name of the area for Overture's own outlines.
function townByList(row: Row, cities: string[], centre?: number): Verdict {
  const { town, also } = row.said!
  if (!town) return
  if (!cities.length) return "silent"
  if (listed(cities, town)) return "right"
  if (listed(cities, also)) return "apart"
  const strange = !cities.some((c) => forms(c).some((k) => known[row.place].towns.has(k)))
  return strange && (centre ?? Infinity) < 50 ? "apart" : "wrong"
}
function regionByList(row: Row, regions: string[]): Verdict {
  const { region } = row.said!
  if (!region?.length) return
  if (!regions.length) return "silent"
  if (listed(regions, region)) return "right"
  // The two sources divide some countries differently. Only a region of the lists' own can contradict them.
  return row.region && regions.some((r) => among(r, row.region!)) && !regions.some((r) => forms(r).some((k) => known[row.place].regions.has(k))) ? "apart" : "wrong"
}

type Judged = Record<"country" | "region" | "town" | "rural" | "listRegion" | "listTown", Verdict>
function judge(row: Row, hit: Hit): Judged {
  const city = hit && (hit.city === undefined ? hit.name : hit.city)
  const judged: Judged = { country: yes(!!hit && row.country.includes(hit.country ?? "")), region: undefined, town: undefined, rural: undefined, listRegion: undefined, listTown: undefined }
  if (row.set === "lists") {
    const centre = hit?.lat === undefined || hit.lng === undefined ? undefined : km(row.lat, row.lng, hit.lat, hit.lng)
    judged.listRegion = regionByList(row, hit?.region ? [hit.region] : [])
    judged.listTown = townByList(row, city ? [city] : [], centre)
    return judged
  }
  if (row.region) judged.region = yes(!!hit?.region && among(hit.region, row.region))
  if (row.town) judged.town = city ? yes(among(city, row.town.names)) : "silent"
  if (row.kind === "rural") judged.rural = yes(!!hit && (!city || among(city, row.near!)))
  return judged
}
const outlines = rows.map((row): Judged | undefined =>
  row.set === "lists"
    ? { country: "right", region: undefined, town: undefined, rural: undefined, listRegion: regionByList(row, row.region ?? []), listTown: row.kind === "unmapped" ? undefined : townByList(row, row.town?.names ?? [], 0) }
    : undefined,
)
async function run(dir: string) {
  const { startup, results } = await ask<Hit>(dir, rows.map(({ lat, lng }) => ({ kind: "reverse", query: `${lat},${lng}` })), processes)
  if (results[0].skipped) throw Error(`${dir} has no reverse()`)
  return { startup, hits: results.map((r) => r.hit ?? null), judged: rows.map((row, i) => judge(row, results[i].hit ?? null)) }
}
const mine = await run(dir)

type Measure = keyof Judged
const FEWEST = 20 // A country and measure with fewer judged points is noise, and would weigh as much as the others.
const at = rows.map((_, i) => i)
const share = (of: number[], measure: Measure, from: (Judged | undefined)[] = mine.judged) => {
  const verdicts = of.map((i) => from[i]?.[measure]).filter((v) => v && v !== "apart")
  return verdicts.length >= FEWEST ? percent(verdicts.filter((v) => v === "right").length / verdicts.length) : "-"
}
const part = (of: number[], measure: Measure, verdict: Verdict) => {
  const verdicts = of.map((i) => mine.judged[i][measure]).filter(Boolean)
  return verdicts.length ? percent(verdicts.filter((v) => v === verdict).length / verdicts.length) : "-"
}
const MEASURES: Measure[] = ["country", "region", "town", "listRegion", "listTown"]
const scored = (countries: string[], judged: Judged[]): Scored[] => {
  const all = at.filter((i) => rows[i].set !== "tiny" && countries.includes(rows[i].place)).flatMap((i) =>
    MEASURES.flatMap((m) => (judged[i][m] && judged[i][m] !== "apart" ? [{ group: `${rows[i].place} ${m}`, item: `${i}`, value: +(judged[i][m] === "right") }] : [])),
  )
  return [...Map.groupBy(all, (r) => r.group).values()].filter((of) => of.length >= FEWEST).flat()
}

const dist = realpathSync(resolve(dir, "dist"))
const kilobytes = readdirSync(dist, { withFileTypes: true, recursive: true }).filter((f) => f.isFile()).map((f) => readFileSync(resolve(f.parentPath, f.name))).reduce((total, bytes) => total + Math.min(bytes.length, brotliCompressSync(bytes).length), 0)
console.log(`${dir}, ${held ? "held" : "tuning"} half: ${Math.round(kilobytes / 1000)} KB, ${rows.length} points, startup ${Math.round(mine.startup)} ms`)

const line = (of: number[]) => {
  const [areas, lists] = ["areas", "lists"].map((set) => of.filter((i) => rows[i].set === set))
  return {
    points: of.length,
    country: share(of, "country"),
    region: share(areas, "region"),
    town: share(areas, "town"),
    rural: share(areas, "rural"),
    "lists: region": share(lists, "listRegion"),
    "lists: town": share(lists, "listTown"),
    silent: part(lists, "listTown", "silent"),
    apart: part(lists, "listTown", "apart"),
    judged: lists.filter((i) => mine.judged[i].listTown && mine.judged[i].listTown !== "apart").length,
    "outlines: town": share(lists, "listTown", outlines),
  }
}
console.log("percent right by country. Columns up to rural: against the outlines. After that: against the settlement and postcode lists")
for (const [group, countries] of Object.entries(GROUPS)) console.table(Object.fromEntries(countries.map((c) => [group === c ? c : `${group === "Latin America" ? "LatAm" : group} ${c}`, line(at.filter((i) => rows[i].place === c && rows[i].set !== "tiny"))])))

console.log("by group: the mean over its countries of country, region and town by the outlines, and region and town by the lists")
const summary = Object.fromEntries(
  Object.entries(GROUPS).map(([group, countries]) => {
    const all = scored(countries, mine.judged)
    const only = (m: Measure) => { const s = all.filter((r) => r.group.endsWith(` ${m}`)); return s.length ? percent(meanOfGroups(s)) : "-" }
    const byType = (type: string) => { const s = all.filter((r) => rows[+r.item].type === type); return s.length ? percent(meanOfGroups(s)) : "-" }
    return [group, { score: percent(meanOfGroups(all)), "95% range": bootstrap(all), ...Object.fromEntries(MEASURES.map((m) => [m, only(m)])), "where people live": byType("people"), "evenly over land": byType("land") }]
  }),
)
console.table(summary)

// Where the missed towns of the lists come from. The first two can't be mended by a better drawing of the same outlines.
const causes = COUNTRIES.flatMap((country) => {
  const judged = at.filter((i) => rows[i].set === "lists" && rows[i].place === country && mine.judged[i].listTown && mine.judged[i].listTown !== "apart")
  const missed = judged.filter((i) => mine.judged[i].listTown !== "right")
  if (judged.length < FEWEST) return []
  const of = (test: (i: number) => boolean) => percent(missed.filter(test).length / judged.length)
  const bare = (i: number) => !rows[i].town
  const agree = (i: number) => outlines[i]!.listTown === "right"
  return [[country, { judged: judged.length, "missed, %": of(() => true), "no town outline there": of(bare), "outline names another": of((i) => !bare(i) && !agree(i)), "outline right, package not": of((i) => !bare(i) && agree(i)) }] as const]
})
console.log("towns of the lists that were missed, and why, in percent of those judged. Worst 20 countries")
console.table(Object.fromEntries(causes.sort((a, b) => b[1]["missed, %"] - a[1]["missed, %"]).slice(0, 20)))

const small = at.filter((i) => rows[i].set === "tiny")
const types = [...new Set(small.map((i) => rows[i].type))]
console.log("tiny areas")
console.table(Object.fromEntries([...types, "all"].map((type) => {
  const of = small.filter((i) => type === "all" || rows[i].type === type)
  const places = Map.groupBy(of, (i) => rows[i].place)
  const whole = [...places.values()].filter((is) => is.every((i) => mine.judged[i].country === "right")).length
  return [type, { places: places.size, points: of.length, country: share(of, "country"), "places with every country right": percent(whole / places.size), region: share(of, "region"), town: share(of, "town"), "no answer": percent(of.filter((i) => !mine.hits[i]).length / of.length) }]
})))
if (!held) {
  const places = Map.groupBy(small.filter((i) => rows[i].type !== "small island"), (i) => rows[i].place)
  const failing = [...places].map(([place, is]) => [place, is.filter((i) => mine.judged[i].country !== "right"), is.length] as const).filter(([, bad]) => bad.length)
  console.log(`countries, dependencies and exclaves with a wrong country: ${failing.map(([place, bad, all]) => `${place} ${bad.length} of ${all} (${[...new Set(bad.map((i) => mine.hits[i]?.country ?? "none"))].join()})`).join("; ") || "none"}`)
}
const score = Object.values(summary).reduce((sum, s) => sum + s.score, 0) / Object.keys(summary).length
console.log(`regional score (mean of the ${Object.keys(summary).length} groups): ${score.toFixed(1)}. Tiny areas, country right: ${share(small, "country")}`)

if (misses)
  for (const i of at) {
    const [row, hit] = [rows[i], mine.hits[i]]
    const wrong = Object.entries(mine.judged[i]).filter(([, v]) => v === "wrong" || v === "silent").map(([m, v]) => (v === "silent" ? `${m} silent` : m))
    if (!wrong.length) continue
    const want = row.said ? `${row.said.name}, ${row.said.municipality} (${row.said.source}); outlines ${row.town?.names[0] ?? row.kind}` : `${row.town?.names[0] ?? row.kind}`
    console.log(`${row.set} ${row.place} ${row.lat},${row.lng} wrong ${wrong.join(", ")} | got ${hit ? [hit.city ?? `(${hit.name})`, hit.region, hit.country].join(", ") : "nothing"} | want ${want}, ${row.region?.[0]}, ${row.country.join("=")}`)
  }

if (against) {
  const other = await run(against)
  const table = Object.fromEntries([...Object.entries(GROUPS), ["tiny", []] as [string, string[]]].map(([group, countries]) => {
    const pairs = at.filter((i) => (group === "tiny" ? rows[i].set === "tiny" : rows[i].set !== "tiny" && countries.includes(rows[i].place))).flatMap((i) =>
      (group === "tiny" ? (["country"] as Measure[]) : MEASURES).flatMap((m) => {
        const [a, b] = [mine.judged[i][m], other.judged[i][m]]
        return a && b && a !== "apart" && b !== "apart" ? [[a === "right", b === "right"]] : []
      }),
    )
    const [first, second] = [pairs.filter(([a, b]) => a && !b).length, pairs.filter(([a, b]) => b && !a).length]
    return [group, { judged: pairs.length, "only first right": first, "only second right": second, "p (exact, two-sided)": +exact(first, second).toPrecision(2) }]
  }))
  console.log(`first is ${dir}, second is ${against}. One point counts once for each measure, so p is a little too small`)
  console.table(table)
}
