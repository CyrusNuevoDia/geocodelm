// node evals/countries/judge/score.ts <module or folder> [--country=<XX>] [--given] [--sealed | --misses]
//
// Scores a package on real addresses (see README.md). It exports geocode(text, { country }), or open(), which gives geocode or forward.
// --given passes the country. --misses lists what went wrong in the tuning half. --sealed is for the final audit alone: totals only.
import { existsSync, readFileSync, statSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { distanceKm } from "../../places.ts"
import { percent, wilson } from "../../stats.ts"

type Row = { country: string; kind: string; query: string; lat: number; lng: number; km: number; sample: string }
const args = process.argv.slice(2), path = args.find((a) => !a.startsWith("--"))
const [given, sealed, misses] = ["--given", "--sealed", "--misses"].map((f) => args.includes(f)), wanted = args.find((a) => a.startsWith("--country="))?.slice(10).toUpperCase()
if (!path || (sealed && misses) || args.some((a) => a.startsWith("--") && !/^--(given|sealed|misses|country=\w\w)$/.test(a))) {
  console.error("usage: node evals/countries/judge/score.ts <module or folder> [--country=<XX>] [--given] [--sealed | --misses]")
  process.exit(2)
}
const full = resolve(path), file = statSync(full).isFile() ? full : ["dist/index.js", "index.ts", "index.js"].map((f) => resolve(full, f)).find((f) => existsSync(f))
if (!file) throw new Error(`nothing to open in ${full}`)
const module = await import(pathToFileURL(file).href), geocoder = module.geocode ? module : await module.open(), ask = (geocoder.geocode ?? geocoder.forward).bind(geocoder)
const rows: Row[] = readFileSync(new URL(`../../../datasets/addresses/${sealed ? "sealed" : "tuning"}.jsonl`, import.meta.url), "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((r) => !wanted || r.country === wanted)
if (!rows.length) throw new Error(`no addresses for ${wanted}`)
const judged = []
for (const r of rows) {
  const hit = given ? await ask(r.query, { country: r.country }) : await ask(r.query)
  judged.push({ ...r, hit, off: hit ? distanceKm(hit.lat, hit.lng, r.lat, r.lng) : Infinity })
}
type Judged = (typeof judged)[number]
const share = (of: Judged[], test: (r: Judged) => boolean) => percent(of.filter(test).length / of.length).toFixed(1).padStart(6)
const line = (label: string, of: Judged[]) => {
  const [people, towns] = ["address", "town"].map((s) => of.filter((r) => r.sample === s)), right = people.filter((r) => r.off <= r.km).length
  console.log(`${label.padEnd(32)}${share(people, (r) => r.off <= r.km)}  ${wilson(right, people.length).padEnd(14)}${towns.length ? share(towns, (r) => r.off <= r.km) : "     -"}${share(people, (r) => r.off <= 10)}${share(people, (r) => !!r.hit?.country && r.hit.country !== r.country)}${share(people, (r) => !r.hit)}  ${people.length}+${towns.length}`)
}
console.log(`${path}, ${sealed ? "sealed" : "tuning"} addresses${given ? ", country given" : ""}. Right means within 25 km of the address.`)
console.log(`${"".padEnd(32)} right  95% range     towns  10km abroad silent  searches`)
const countries = [...new Set(judged.map((r) => r.country))]
for (const c of countries) line(c, judged.filter((r) => r.country === c))
for (const k of new Set(judged.map((r) => r.kind))) line(k, judged.filter((r) => r.kind === k))
const mean = (sample: string) => percent(countries.map((c) => judged.filter((r) => r.country === c && r.sample === sample)).filter((g) => g.length).map((g) => g.filter((r) => r.off <= r.km).length / g.length).reduce((a, b, _, all) => a + b / all.length, 0))
console.log(`mean over ${countries.length} countries: ${mean("address")} by address, ${mean("town")} by town`)
if (misses) for (const r of judged.filter((r) => r.off > r.km)) console.log(`  ${r.country} ${r.query} (${r.lat.toFixed(2)},${r.lng.toFixed(2)}) -> ${r.hit ? `${[r.hit.name, r.hit.region, r.hit.country].filter(Boolean).join(", ")}, ${Math.round(r.off)} km off` : "nothing"}`)
