// node extras/areas/test/score.ts <module or package> [--misses | --held]
//
// Scores countries, regions and typed coordinates. Takes a module that exports open(), or a folder with dist/index.js or index.ts.
// The tuning half can be listed with --misses. The held half only prints totals. An answer without a kind is taken for a town.
import { existsSync, readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../../bench/places.ts"
import { fold, OUT, type Area, type Fair, type Options, type Row } from "./shared.ts"

type Bounds = { south: number; west: number; north: number; east: number } | [west: number, south: number, east: number, north: number]
type Hit = { kind?: string; name: string; region?: string | null; country: string | null; lat: number; lng: number; bounds?: Bounds } | null
type Geocoder = { forward(text: string, options?: Options): Hit | Promise<Hit> }

const [target, flag, ...more] = process.argv.slice(2)
if (!target || more.length || (flag && !["--misses", "--held"].includes(flag))) {
  console.error("usage: node extras/areas/test/score.ts <module or package> [--misses | --held]")
  process.exit(2)
}
const entry = [target, `${target}/dist/index.js`, `${target}/index.ts`, `${target}/index.js`].map((p) => resolve(p)).find((p) => existsSync(p) && statSync(p).isFile())
if (!entry) {
  console.error(`nothing to import at ${target}`)
  process.exit(2)
}
const geocoder: Geocoder = await (await import(pathToFileURL(entry).href)).open()
const rows: Row[] = readFileSync(`${OUT}/${flag === "--held" ? "held" : "tuning"}.jsonl`, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l))
const areas = new Map((JSON.parse(readFileSync(`${OUT}/areas.json`, "utf8")) as Area[]).map((a) => [a.id, a]))

const near = (hit: NonNullable<Hit>, f: Exclude<Fair, { area: number }>) => distanceKm(hit.lat, hit.lng, f.lat, f.lng) <= f.km
function matches(hit: NonNullable<Hit>, f: Fair) {
  const kind = hit.kind ?? "town"
  if (!("area" in f)) return kind === f.kind && near(hit, f)
  const area = areas.get(f.area)!
  if (hit.country !== area.country || !Number.isFinite(hit.lat) || !Number.isFinite(hit.lng)) return false
  // Puerto Rico and its like are countries to GeoNames and regions to others.
  if (area.kind === "country") return kind === "country" || (area.territory === true && kind === "region")
  return kind === "region" && area.names.includes(fold(hit.name))
}
const isRight = ({ allow, fair }: Row, hit: Hit) =>
  allow === "null" ? hit === null : allow === "no point" ? hit?.kind !== "point" : hit !== null && fair.some((f) => matches(hit, f))

/** [south, west, north, east], with east past 180 when the box crosses that meridian. */
const unroll = ([s, w, n, e]: number[]) => [s, w, n, e < w ? e + 360 : e]
function overlap(a: number[], b: number[]) {
  const [p, q] = [unroll(a), unroll(b)]
  const size = ([s, w, n, e]: number[]) => Math.max(0, n - s) * Math.max(0, e - w)
  const shared = Math.max(...[-360, 0, 360].map((turn) => size([Math.max(p[0], q[0]), Math.max(p[1], q[1] + turn), Math.min(p[2], q[2]), Math.min(p[3], q[3] + turn)])))
  return shared / (size(p) + size(q) - shared)
}
const boxOf = (b: Bounds) => (Array.isArray(b) ? [b[1], b[0], b[3], b[2]] : [b.south, b.west, b.north, b.east])

/** Wilson's 95% range, counting each area once however many of its names were asked. */
function range(share: number, n: number) {
  const z = 1.96, mid = (share + (z * z) / (2 * n)) / (1 + (z * z) / n)
  const half = (z / (1 + (z * z) / n)) * Math.sqrt((share * (1 - share)) / n + (z * z) / (4 * n * n))
  return `${(100 * Math.max(0, mid - half)).toFixed(1)} to ${(100 * Math.min(1, mid + half)).toFixed(1)}`
}

let threw = 0
const times: number[] = []
const scored: { row: Row; hit: Hit; right: boolean }[] = []
for (const row of rows) {
  let hit: Hit = null, failed = false
  const at = performance.now()
  try {
    hit = (await geocoder.forward(row.query, row.options)) ?? null
  } catch {
    threw++
    failed = true
  }
  times.push(performance.now() - at)
  scored.push({ row, hit, right: !failed && isRight(row, hit) })
}

console.log(`${flag === "--held" ? "held" : "tuning"} half, ${rows.length} rows${threw ? `, ${threw} threw and count as wrong` : ""}`)
for (const [kind, rs] of Map.groupBy(scored, (r) => r.row.kind)) {
  const right = rs.filter((r) => r.right).length
  console.log(`${kind.padEnd(42)} ${((100 * right) / rs.length).toFixed(1).padStart(5)}%  (${right}/${rs.length})`.padEnd(66), `95% range ${range(right / rs.length, new Set(rs.map((r) => r.row.group)).size)}`)
  if (flag !== "--misses") continue
  const wrong = rs.filter((r) => !r.right)
  const byNotation = Map.groupBy(wrong.filter((r) => r.row.notation), (r) => r.row.notation!)
  if (byNotation.size) console.log("    wrong by notation:", [...byNotation].map(([n, ws]) => `${n} (${ws.length})`).join(", "))
  for (const { row, hit } of wrong.slice(0, 400)) console.log(`    ${row.query}${row.options ? ` ${JSON.stringify(row.options)}` : ""} -> ${hit ? `${hit.kind ?? "town"} ${hit.name}, ${hit.region}, ${hit.country}` : "nothing"}`)
}

// Only areas that were found and that Overture draws. A second opinion, because its outlines and GeoNames' rows don't always agree.
const found = scored.flatMap(({ row, hit, right }) => {
  const area = right && hit ? row.fair.filter((f) => "area" in f && matches(hit, f)).map((f) => areas.get((f as { area: number }).area)!)[0] : undefined
  return area?.box ? [{ hit: hit!, box: area.box }] : []
})
if (found.length) {
  const inside = found.filter(({ hit, box }) => overlap([hit.lat - 1e-6, hit.lng - 1e-6, hit.lat + 1e-6, hit.lng + 1e-6], box) > 0).length
  const drawn = found.filter((f) => f.hit.bounds)
  const fits = drawn.filter(({ hit, box }) => overlap(boxOf(hit.bounds!), box) >= 0.5).length
  console.log(`areas found: middle inside the area's own box ${inside}/${found.length}, bounds given ${drawn.length}/${found.length}, sharing at least half with that box ${fits}/${drawn.length}`)
}
times.sort((a, b) => a - b)
console.log(`${times[times.length >> 1].toFixed(2)} ms a search at the median, ${times[Math.floor(times.length * 0.95)].toFixed(2)} at the 95th percentile`)
