// node extras/zones/test/score.ts <module or package> [--held] [--misses]
//
// A package is a folder with dist/index.js, a module is a .js or .ts file. Either exports open(), whose result has
// reverse(lat, lng) and forward(text) with a timezone in their answers, or just timezone(lat, lng), a name or null.
// What it doesn't offer isn't scored. It can only read its own folder, so everything it needs has to be there.
// --misses lists the wrong tuning answers. The held half only ever prints totals.
import { execFileSync } from "node:child_process"
import { existsSync, realpathSync, statSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../../bench/places.ts"
import { KINDS, clock, loadRows, range, rules, type Row } from "./rows.ts"

const FOUND_KM = 25

const args = process.argv.slice(2)
const [held, misses] = ["--held", "--misses"].map((flag) => args.includes(flag))
const [target, ...rest] = args.filter((a) => a !== "--held" && a !== "--misses")
if (!target || rest.length || !existsSync(target) || (held && misses)) {
  console.error("usage: node extras/zones/test/score.ts <module or package> [--held | --misses]")
  process.exit(2)
}
// The permission flag only matches real paths, and in the cloud dist is a link.
const entry = realpathSync(statSync(target).isDirectory() ? resolve(target, "dist/index.js") : target)
const runner = resolve(import.meta.dirname, "runner.ts")
const readable = [dirname(entry), resolve(dirname(entry), "dist")].filter((folder) => existsSync(folder)).map((folder) => realpathSync(folder))

const rows = loadRows(held ? "held" : "tune")
const asked = rows.filter((r) => r.text), points = rows.filter((r) => !r.text)
const { zones, found, ms } = JSON.parse(
  execFileSync(process.execPath, ["--permission", ...readable.map((folder) => `--allow-fs-read=${folder}/*`), `--allow-fs-read=${runner}`, runner, pathToFileURL(entry).href], {
    input: JSON.stringify({ points: points.map((r) => [r.lat, r.lng]), texts: asked.map((r) => r.text) }),
    maxBuffer: 1 << 28,
  }).toString(),
) as { zones?: (string | null)[]; found?: ({ zone: string | null; lat: number; lng: number } | null)[]; ms: number }

type Judged = Row & { zone: string | null; place?: boolean; right: boolean; clockRight: boolean }
const judge = (row: Row, zone: string | null, place?: boolean): Judged => {
  // Nobody sets a ship's clock by a place, so no answer is right at sea too.
  const agrees = (read: (zone: string) => string) => (zone ? !!read(zone) && row.zones.some((z) => read(z) === read(zone)) : row.kind === "sea")
  return { ...row, zone, place, right: agrees(rules), clockRight: agrees(clock) }
}
const judged = [
  ...(zones ? points.map((row, i) => judge(row, zones[i])) : []),
  ...(found ? asked.map((row, i) => judge(row, found[i]?.zone ?? null, !!found[i] && distanceKm(row.lat, row.lng, found[i].lat, found[i].lng) <= FOUND_KM)) : []),
]

if (misses) for (const r of judged) if (!r.right) console.log(`${r.kind}: ${r.name}, ${r.country} ${r.lat},${r.lng} got ${r.zone} want ${r.zones.join(" or ")}${r.clockRight ? ", same clock in 2027" : ""}${r.why ? ` (${r.why})` : ""}`)

const share = (rs: Judged[], right: (r: Judged) => boolean) => {
  const n = rs.filter(right).length
  return { percent: +((100 * n) / rs.length).toFixed(1), range: range(n, rs.length).map((x) => x.toFixed(1)).join(" to ") }
}
console.log(`${held ? "held" : "tuning"} half, ${target}, rules from tz ${process.versions.tz}${zones ? `, ${ms.toFixed(3)} ms a point` : ", no reverse()"}`)
console.table(
  Object.fromEntries(
    KINDS.map((kind) => [kind, judged.filter((r) => r.kind === kind)] as const)
      .filter(([, rs]) => rs.length)
      .map(([kind, rs]) => {
        const zone = share(rs, (r) => r.right), time = share(rs, (r) => r.clockRight)
        return [kind, { rows: rs.length, "zone right": zone.percent, "95% range": zone.range, "clock right 2027": time.percent, "95% range ": time.range }]
      }),
  ),
)
const lost = judged.filter((r) => r.place === false).length
if (found) console.log(`by name: ${lost} of ${asked.length} answers are missing or over ${FOUND_KM} km from the place meant`)
