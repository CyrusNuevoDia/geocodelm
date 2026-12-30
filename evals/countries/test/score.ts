// node evals/countries/test/score.ts <module or folder> [--country=<XX>] [--given] [--held | --misses]
//
// Scores the searches of evals/countries/test/regional together with the ones made here (see README.md), by country, kind and source, with 95% ranges.
// The package is a folder (its dist/index.js, index.ts or index.js) or a file. It exports geocode(text, { country }), or open(), which gives
// geocode(text, { country }) or forward(text, { country }). Either returns { lat, lng } or null, now or as a promise.
// --given passes the country the answer is in, as an ISO code. Without it the package has to find the country itself.
// Half the places are for tuning, and --misses lists what went wrong there. --held scores the other half and prints totals only.
import { existsSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../places.ts"
import { bootstrap, meanOfGroups, percent, wilson } from "../../stats.ts"
import { isHeld, placeOf, rows, type Row } from "./rows.ts"

type Hit = { lat: number; lng: number; name?: string; region?: string | null; country?: string } | null | undefined
type Judged = Row & { hit: Hit; right: boolean }

const args = process.argv.slice(2)
const path = args.find((a) => !a.startsWith("--"))
const [given, held, misses] = ["--given", "--held", "--misses"].map((flag) => args.includes(flag))
const wanted = args.find((a) => a.startsWith("--country="))?.slice(10).toUpperCase()
const known = [...new Set(rows.map((r) => r.country))].sort()
if (!path || (held && misses) || (wanted && !known.includes(wanted)) || args.some((a) => a.startsWith("--") && !/^--(given|held|misses|country=.+)$/.test(a))) {
  console.error(`usage: node evals/countries/test/score.ts <module or folder> [--country=<${known.join("|")}>] [--given] [--held | --misses]`)
  process.exit(2)
}

const full = resolve(path)
const file = statSync(full).isFile() ? full : ["dist/index.js", "index.ts", "index.js"].map((f) => resolve(full, f)).find((f) => existsSync(f))
if (!file) throw new Error(`nothing to open in ${full}`)
const module = await import(pathToFileURL(file).href)
const geocoder = module.geocode ? module : await module.open()
const ask: (text: string, options?: { country: string }) => Hit | Promise<Hit> = (geocoder.geocode ?? geocoder.forward).bind(geocoder)

const judged: Judged[] = []
for (const row of rows.filter((r) => isHeld(r) === held && (!wanted || r.country === wanted))) {
  const hit = given ? await ask(row.query, { country: row.country }) : await ask(row.query)
  judged.push({ ...row, hit, right: !!hit && distanceKm(hit.lat, hit.lng, row.lat, row.lng) <= row.km })
}

function line(label: string, of: Judged[]) {
  const right = of.filter((r) => r.right).length
  const abroad = of.filter((r) => r.hit?.country && r.hit.country !== r.country).length
  console.log(`  ${label.padEnd(56)} ${percent(right / of.length).toFixed(1).padStart(5)}%  ${`(${right}/${of.length})`.padEnd(12)} 95% range ${wilson(right, of.length).padEnd(14)}  no answer ${of.filter((r) => !r.hit).length}, other country ${abroad}`)
}
/** Kinds with fewer than 20 searches in a country count as one kind together, or a single search could move the mean by points. */
function kinds(of: Judged[]) {
  const sizes = Map.groupBy(of, (r) => r.kind)
  // Searches for one place aren't independent, so they're resampled together.
  return of.map((r) => ({ group: sizes.get(r.kind)!.length < 20 ? "small kinds" : r.kind, item: placeOf(r), value: +r.right }))
}

const countries = [...Map.groupBy(judged, (r) => r.country)].sort((a, b) => b[1].length - a[1].length)
console.log(`${path}, ${held ? "held" : "tuning"} half, ${judged.length} searches, country ${given ? "given" : "not given"}. Right means within 25 km, or within the area's size where only an area is named.`)
for (const [country, of] of countries.filter(([, of]) => wanted || of.length >= 100)) {
  console.log(`\n${country}`)
  for (const [kind, these] of Map.groupBy(of, (r) => r.kind)) {
    line(kind, these)
    if (misses)
      for (const { query, hit, lat, lng } of these.filter((r) => !r.right))
        console.log(`      ${query} (${lat.toFixed(2)},${lng.toFixed(2)}) -> ${hit ? `${[hit.name, hit.region, hit.country].filter(Boolean).join(", ")}, ${Math.round(distanceKm(hit.lat, hit.lng, lat, lng))} km off` : "nothing"}`)
  }
  for (const [source, these] of Map.groupBy(of, (r) => r.source)) line(`truth: ${source}`, these)
}

console.log(`\nBy country`)
for (const [country, of] of countries) line(country, of)
line("all", judged)
console.log(`\nMean over kinds`)
for (const [country, of] of countries.filter(([, of]) => of.length >= 100)) console.log(`  ${country}  ${percent(meanOfGroups(kinds(of))).toFixed(1).padStart(5)}%  95% range ${bootstrap(kinds(of))}`)
