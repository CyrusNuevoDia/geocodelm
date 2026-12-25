// Prints how the rows are spread over countries, continents and scripts, both halves together and totals only.
import { readFileSync } from "node:fs"
import { DATA, OUT, type Area, type Row } from "./shared.ts"
const read = (p: string) => readFileSync(p, "utf8").trimEnd().split("\n")
const rows = ["tuning", "held"].flatMap((h) => read(`${OUT}/${h}.jsonl`).map((l) => JSON.parse(l) as Row))
const areas = new Map((JSON.parse(readFileSync(`${OUT}/areas.json`, "utf8")) as Area[]).map((a) => [String(a.id), a]))
const continent = new Map(read(`${DATA}/geonames/countryInfo.txt`).filter((l) => !l.startsWith("#")).map((l) => l.split("\t")).map((c) => [c[0], c[8]]))
const SCRIPTS = ["Latin", "Cyrillic", "Arabic", "Han", "Devanagari", "Hangul", "Hebrew", "Greek", "Thai", "Georgian", "Armenian", "Bengali", "Tamil", "Katakana", "Ethiopic", "Khmer"]
const scriptOf = (s: string) => SCRIPTS.find((x) => new RegExp(`\\p{Script=${x}}`, "u").test(s)) ?? "other"
const show = (title: string, keys: string[], most = 12) => {
  const counts = [...Map.groupBy(keys, (k) => k)].map(([k, v]) => [k, v.length] as const).sort((a, b) => b[1] - a[1])
  console.log(`${title}: ${counts.slice(0, most).map(([k, n]) => `${k} ${n} (${((100 * n) / keys.length).toFixed(0)}%)`).join(", ")}, ${counts.length} in all`)
}
const about = rows.flatMap((r) => (areas.has(r.group) ? [{ r, a: areas.get(r.group)! }] : []))
const regions = about.filter((x) => x.a.kind === "region")
show("region rows by country", regions.map((x) => x.a.country))
show("region rows by continent", regions.map((x) => continent.get(x.a.country)!))
show("region rows, by population, by country", regions.filter((x) => /by population/.test(x.r.kind)).map((x) => x.a.country))
show("rows about areas by script", about.map((x) => scriptOf(x.r.query)), 17)
show("rows in other scripts", about.filter((x) => /other scripts/.test(x.r.kind)).map((x) => scriptOf(x.r.query)), 17)
console.log(`${about.filter((x) => x.r.fair.length > 1).length} of ${about.length} rows about areas have more than one fair answer`)
