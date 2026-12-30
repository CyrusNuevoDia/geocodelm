// node evals/countries/test/regional/score.ts <package folder or module> [--group=<name>] [--held | --misses]
//
// The package is a folder (its dist/index.js, index.ts or index.js) or a file. It exports open(), which gives forward(text) or geocode(text),
// and either returns { lat, lng } or null, now or as a promise. The rows are in east.jsonl and west.jsonl, one format for both (see rows.ts).
// Half the places are for tuning, and --misses lists what went wrong there. --held scores the other half and prints totals only.
import { existsSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../../places.ts"
import { bootstrap, meanOfGroups, percent, wilson } from "../../../stats.ts"
import { isHeld, placeOf, rows, type Row } from "./rows.ts"

type Hit = { lat: number; lng: number; name?: string; region?: string; country?: string } | null | undefined
type Judged = Row & { hit: Hit; right: boolean }

const args = process.argv.slice(2)
const given = args.find((a) => !a.startsWith("--"))
const [held, misses] = ["--held", "--misses"].map((flag) => args.includes(flag))
const wanted = args.find((a) => a.startsWith("--group="))?.slice(8)
const known = [...new Set(rows.map((r) => r.group))]
if (!given || (held && misses) || (wanted && !known.includes(wanted)) || args.some((a) => a.startsWith("--") && !/^--(held|misses|group=.+)$/.test(a))) {
  console.error(`usage: node evals/countries/test/regional/score.ts <package folder or module> [--group=<${known.join("|")}>] [--held | --misses]`)
  process.exit(2)
}

const path = resolve(given)
const file = statSync(path).isFile() ? path : ["dist/index.js", "index.ts", "index.js"].map((f) => resolve(path, f)).find((f) => existsSync(f))
if (!file) throw new Error(`nothing to open in ${path}`)
const geocoder = await (await import(pathToFileURL(file).href)).open()
const ask: (text: string) => Hit | Promise<Hit> = (geocoder.geocode ?? geocoder.forward).bind(geocoder)

const judged: Judged[] = []
for (const row of rows.filter((r) => isHeld(r) === held && (!wanted || r.group === wanted))) {
  const hit = await ask(row.query)
  judged.push({ ...row, hit, right: !!hit && distanceKm(hit.lat, hit.lng, row.lat, row.lng) <= row.km })
}

function line(label: string, of: Judged[]) {
  const right = of.filter((r) => r.right).length
  const silent = of.filter((r) => !r.hit).length
  console.log(`  ${label.padEnd(46)} ${percent(right / of.length).toFixed(1).padStart(5)}%  ${`(${right}/${of.length})`.padEnd(10)} 95% range ${wilson(right, of.length).padEnd(13)}  no answer ${silent}`)
}

console.log(`${given}, ${held ? "held" : "tuning"} half, ${judged.length} searches. Right means within 25 km, or within the area's size where only an area is named.`)
for (const group of new Set(judged.map((r) => r.group))) {
  const of = judged.filter((r) => r.group === group)
  console.log(`\n${group}`)
  for (const kind of new Set(of.map((r) => r.kind))) {
    const these = of.filter((r) => r.kind === kind)
    line(kind, these)
    if (misses)
      for (const { query, hit, lat, lng, country } of these.filter((r) => !r.right))
        console.log(`      ${query} (${country} ${lat.toFixed(2)},${lng.toFixed(2)}) -> ${hit ? `${[hit.name, hit.region, hit.country].filter(Boolean).join(", ")}, ${Math.round(distanceKm(hit.lat, hit.lng, lat, lng))} km off` : "nothing"}`)
  }
  const countries = new Set(of.map((r) => r.country))
  if (countries.size > 1) for (const country of countries) line(`in ${country}`, of.filter((r) => r.country === country))
  line("all", of)
  // Searches for one place aren't independent, so they're resampled together.
  const scored = of.map((r) => ({ group: r.kind, item: placeOf(r), value: +r.right }))
  console.log(`  ${"mean over kinds".padEnd(46)} ${percent(meanOfGroups(scored)).toFixed(1).padStart(5)}%  ${"".padEnd(10)} 95% range ${bootstrap(scored)}`)
}
