// node --max-old-space-size=12000 evals/forward/more.ts
//
// Writes datasets/outside/more.jsonl: the real searches in the full geocoder-tester and Pelias suites that cases.ts doesn't have.
// Needs datasets/outside/full (both repositories) and datasets/geonames-all/populated.tsv (every settlement in GeoNames).
//
// The rule, fixed before any package was scored on these rows:
// 1. Files are taken or left whole, by the lists below. Left out: half-typed text, searches that lean on the user's location, tests with
//    no answer we can place (OpenStreetMap ids), and Python code. A Pelias test counts only if its text is all the service was given.
// 2. The search has to name a town, village or region. If the test says which town it expects, that town (or another name for it) has to
//    be in the text, give or take one letter in five. If it only gives coordinates, some settlement in GeoNames with a recorded population
//    or an administrative seat has to be named in the text and lie within reach of them. "Goroka Airport" also counts when all that's
//    left without the words for airport is the name of any settlement nearby. A French address with a postcode and no town is kept
//    as a kind of its own, which stays out of the headline (see outside.ts).
// 3. The truth is the test's own coordinates. Failing that, the expected town in GeoNames, in the department its postcode names.
//    A town we can't find, or that shares its name with one of similar size elsewhere, is skipped and counted.
import { createReadStream, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename, resolve } from "node:path"
import { createInterface } from "node:readline"
import { cases, countryCodes, fieldsOf, isHeld, type Truth } from "../cases.ts"
import { distanceKm, loadRegions } from "../places.ts"

const KM = 25
const data = resolve(import.meta.dirname, "../../datasets")
const full = `${data}/outside/full`

const MISSPELT = "French address, misspelt"
const REGION_METRES = 15_000 // How far off a test lets the answer be tells its regions (15 km and up) from its towns.
const FILES: [RegExp, string][] = [
  [/autocomplete|location_bias|test_suggest|test_i18n|test_paris|test_generic|test_hamlet|test_pois\.yml|reverse/, ""],
  [/fuzzy\/test_addresses_fuzzy/, MISSPELT],
  [/france\/.*(test_addresses|_relays_addresses|_buildings_addresses|culture_buildings)\.csv/, "French address"],
  [/airports/, "airport"],
  [/museum|wikivoyage|stations|\/poi\/|\/areas\//, "sight or station"],
  [/user_input|typo|abbreviations|synonym|housenumber|test_address|test_streets|test_fuzzy|with_noise|long_queries/, "street search to city"],
  [/test_admin|test_regions|villages|cities|towns|test_basic|test_base/, "city"],
]
const POSTCODE_ONLY = "French address, postcode only"
const AIRPORT_WORDS = new Set("airport international regional municipal county field airfield heliport aerodrome airpark airstrip airbase base air force station seaplane".split(" "))

const LETTERS: Record<string, string> = { œ: "oe", æ: "ae", ß: "ss", ø: "o", ł: "l", đ: "d", ı: "i" }
const fold = (s: string) =>
  s.toLowerCase().replace(/[œæßøłđı]/g, (c) => LETTERS[c]).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/\bst\b/g, "saint").replace(/\bste\b/g, "sainte")

type Row = Record<string, string>
type Wanted = { name: string; country?: string; region?: string; department?: string }
type Draft = { kind: string; source: string; query: string; at?: Truth; town?: Wanted }
const drafts: Draft[] = []
const counts = new Map<string, Record<string, number>>()
const count = (source: string, what: string) => {
  const tally = counts.get(source) ?? counts.set(source, {}).get(source)!
  tally[what] = (tally[what] ?? 0) + 1
}

/** Just enough YAML for these files: a search per top-level key, and indented `key: value` lines below it. */
function yamlRows(text: string): Row[] {
  const rows: Row[] = []
  const bare = (s: string) => s.trim().replace(/^(['"])(.*)\1$/, "$2")
  for (const line of text.split("\n")) {
    const [, indent, key, value] = /^(\s*)(.+?):(?:\s+(.*))?$/.exec(line) ?? []
    if (!key) continue
    if (!indent) rows.push({ query: bare(key) })
    else if (key === "query") rows.at(-1)!.query = bare(value)
    else if (value) rows.at(-1)![`expected_${key}`] = bare(value)
  }
  return rows
}
function csvRows(text: string): Row[] {
  const [head, ...lines] = text.trim().split("\n")
  const separator = head.includes(";") ? ";" : ","
  const columns = head.trim().split(separator)
  return lines.map((line) => Object.fromEntries(fieldsOf(line, separator).slice(0, columns.length).map((value, i) => [columns[i], value.trim()])))
}

const department = (postcode = "") => {
  if (!/^\d{4,5}$/.test(postcode)) return undefined
  const code = postcode.padStart(5, "0")
  return code.startsWith("20") ? (code < "20200" ? "2A" : "2B") : code.slice(0, 2)
}
const COUNTRY: [RegExp, string][] = [[/\/france\//, "FR"], [/\/germany\//, "DE"], [/\/italy\//, "IT"], [/\/poland\//, "PL"], [/\/netherlands\//, "NL"], [/\/usa\//, "US"]]
const labelOf = (row: Row) => (row.expected_housenumber && row.expected_street ? `${row.expected_housenumber} ${row.expected_street}` : row.expected_name ?? "")

// The misspelt addresses are copies of the plain ones, which show where the town starts.
const plainTown = new Map<string, string>()
const tests = `${full}/geocoder-tester/geocoder_tester`
const files = readdirSync(tests, { recursive: true, encoding: "utf8" }).filter((f) => /\.(csv|yml)$/.test(f)).sort((a, b) => +a.includes("fuzzy") - +b.includes("fuzzy") || (a < b ? -1 : 1))
for (const file of files) {
  const kind = FILES.find(([pattern]) => pattern.test(file))?.[1]
  if (!kind) {
    count(file, "file left out")
    continue
  }
  const text = readFileSync(`${tests}/${file}`, "utf8")
  const country = COUNTRY.find(([pattern]) => pattern.test(`/${file}`))?.[1]
  for (const row of file.endsWith(".yml") ? yamlRows(text) : csvRows(text)) {
    const query = row.query?.trim()
    if (!query) continue
    const label = labelOf(row)
    const [lat, lng, metres] = (row.expected_coordinate ?? "").split(",").map(Number)
    let name = row.expected_city || (kind === "city" ? row.expected_name : "")
    if (!name && kind.startsWith("French")) {
      const address = `${label}|${row.expected_postcode}`
      const typed = label && query.toLowerCase().startsWith(label.toLowerCase()) ? query.slice(label.length).trim() : ""
      // In a misspelt address the town itself may be misspelt, so the plain copy knows better.
      if (typed && kind !== MISSPELT) plainTown.set(address, typed)
      name = kind === MISSPELT ? plainTown.get(address) || typed : typed || plainTown.get(address) || ""
    }
    const postcode = row.expected_postcode || (country === "FR" ? /(?<!\d)\d{5}(?!\d)/.exec(query)?.[0] : undefined)
    drafts.push({
      kind: kind === "city" && metres >= REGION_METRES ? "region" : kind, query, source: file.replace("world/", ""),
      at: lng !== undefined && !Number.isNaN(lng) ? { lat, lng, km: Math.max(KM, (metres || 0) / 1000) } : undefined,
      town: name ? { name, country, department: country === "FR" ? department(postcode) : undefined } : undefined,
    })
  }
}

const TEXT_ONLY = new Set(["text", "lang", "size", "layers", "sources", "api_key"])
for (const file of readdirSync(`${full}/pelias/test_cases`).filter((f) => f.endsWith(".json"))) {
  const suite = JSON.parse(readFileSync(`${full}/pelias/test_cases/${file}`, "utf8"))
  for (const test of suite.tests ?? []) {
    if (file.startsWith("autocomplete") || (test.endpoint ?? suite.endpoint ?? "search") !== "search" || !test.in?.text || Object.keys(test.in).some((key) => !TEXT_ONLY.has(key))) {
      count(file, "half-typed, or more than text")
      continue
    }
    const want = test.expected?.properties?.[0] ?? {}
    const name = want.locality ?? (want.layer === "locality" || want.gid?.includes(":locality:") ? want.name : undefined)
    const [lng, lat] = test.expected?.coordinates?.flat() ?? []
    drafts.push({
      kind: "typed by hand", source: file, query: test.in.text.trim(),
      at: lat !== undefined ? { lat: +lat, lng: +lng, km: KM } : undefined,
      town: name ? { name, country: countryCodes.get(want.country_a), region: want.region ?? want.region_a } : undefined,
    })
  }
}

const words = (d: Draft) => fold(d.query).split(" ").filter((w) => d.kind !== "airport" || !AIRPORT_WORDS.has(w))
function runs(list: string[], longest = 6) {
  const out: string[] = []
  for (let from = 0; from < list.length; from++) for (let to = from + 1; to <= Math.min(list.length, from + longest); to++) out.push(list.slice(from, to).join(" "))
  return out
}
const wanted = new Set(drafts.flatMap((d) => [...(d.town ? [fold(d.town.name)] : []), ...(d.at ? runs(words(d)) : [])]).filter((s) => s.length >= 3 || drafts.some((d) => d.town && fold(d.town.name) === s)))

type Settlement = { lat: number; lng: number; code: string; country: string; region: string; department: string; population: number; names: string[] }
const named = new Map<string, Settlement[]>()
for await (const line of createInterface({ input: createReadStream(`${data}/geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  if (/^PPL(Q|W|H|CH)$/.test(c[7])) continue
  const names = [...new Set([c[1], c[2], ...c[3].split(",")].map(fold))].filter(Boolean)
  const hits = names.filter((name) => wanted.has(name))
  if (!hits.length) continue
  const settlement = { lat: +c[4], lng: +c[5], code: c[7], country: c[8], region: c[10], department: c[11], population: +c[14], names }
  for (const name of hits) named.get(name)?.push(settlement) ?? named.set(name, [settlement])
}

const regions = loadRegions()
const isSeat = (s: Settlement) => /^PPL(A|C|G|S)/.test(s.code)
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => distanceKm(a.lat, a.lng, b.lat, b.lng)

function locate({ name, country, region, department }: Wanted): Settlement | "not in GeoNames" | "several towns of that name" {
  const all = (named.get(fold(name)) ?? []).filter(
    (s) => (!country || s.country === country) && (!region || [s.region, regions.get(`${s.country}.${s.region}`) ?? ""].some((r) => fold(r) === fold(region))),
  )
  const inDepartment = all.filter((s) => s.department === department)
  const pool = department && inDepartment.length ? inDepartment : all
  const towns = pool.filter((s) => s.code !== "PPLX")
  const [best, ...rest] = (towns.length ? towns : pool).sort((a, b) => b.population - a.population || +isSeat(b) - +isSeat(a))
  if (!best) return "not in GeoNames"
  const rivals = rest.filter((s) => s.population * 10 >= best.population && isSeat(s) >= isSeat(best) && km(s, best) > KM)
  return rivals.length ? "several towns of that name" : best
}

function edits(a: string, b: string, most: number) {
  if (Math.abs(a.length - b.length) > most) return most + 1
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + +(a[i - 1] !== b[j - 1]))
    row = next
  }
  return row[b.length]
}
const mentions = (query: string, names: string[]) => {
  const parts = runs(fold(query).split(" "), 8)
  return names.some((name) => parts.includes(name)) || names.slice(0, 1).some((name) => parts.some((part) => edits(part, name, Math.floor(name.length / 5)) <= Math.floor(name.length / 5)))
}
const namesNearby = (d: Draft) => {
  const left = words(d)
  const near = (s: Settlement) => s.code !== "PPLX" && km(s, d.at!) <= d.at!.km
  return (d.kind === "airport" && (named.get(left.join(" ")) ?? []).some(near)) || runs(left).some((run) => (named.get(run) ?? []).some((s) => (s.population > 0 || isSeat(s)) && near(s)))
}

const seen = new Set(cases.map((c) => fold(c.query)))
const kept: { kind: string; source: string; query: string; truth: Truth }[] = []
const dropped: Record<string, string[]> = {}
const agreement: number[] = []
for (const d of drafts) {
  const drop = (why: string) => {
    count(d.source, why)
    if (!isHeld(d.query)) (dropped[why] ??= []).push(`${d.query}  [${d.source}]`)
  }
  if (seen.has(fold(d.query))) {
    drop("already in the test")
    continue
  }
  const found = d.town && locate(d.town)
  const town = typeof found === "object" ? found : undefined
  if (town && d.at) agreement.push(km(town, d.at))
  const says = (d.town && mentions(d.query, [fold(d.town.name), ...(town?.names ?? [])])) || (d.at && namesNearby(d))
  const postcodeOnly = !says && d.kind.startsWith("French") && /(?<!\d)\d{5}(?!\d)/.test(d.query)
  if (!says && !postcodeOnly) drop(d.town || d.at ? "names no town" : "no answer we can place")
  else if (!d.at && !town) drop(found as string)
  else {
    seen.add(fold(d.query))
    count(d.source, "kept")
    kept.push({ kind: postcodeOnly ? POSTCODE_ONLY : d.kind, source: d.source, query: d.query, truth: d.at ?? { lat: town!.lat, lng: town!.lng, km: KM } })
  }
}
writeFileSync(`${data}/outside/more.jsonl`, kept.map((r) => JSON.stringify(r)).join("\n") + "\n")

console.table(Object.fromEntries([...counts].map(([file, tally]) => [file.length > 60 ? `…${basename(file)}` : file, tally])))
const total: Record<string, number> = {}
for (const tally of counts.values()) for (const [what, n] of Object.entries(tally)) total[what] = (total[what] ?? 0) + n
console.log("all files", total)
const kinds = [...new Set(kept.map((r) => r.kind))]
console.table(Object.fromEntries(kinds.map((kind) => {
  const of = kept.filter((r) => r.kind === kind)
  return [kind, { all: of.length, tuning: of.filter((r) => !isHeld(r.query)).length, held: of.filter((r) => isHeld(r.query)).length }]
})))
const share = (reach: number) => ((100 * agreement.filter((d) => d <= reach).length) / agreement.length).toFixed(1)
console.log(`${kept.length} kept. Where a test gives both coordinates and a town (${agreement.length}), the town we found is within 5 km in ${share(5)}% and 25 km in ${share(KM)}%`)

// Only the tuning half is ever shown.
const some = (list: string[]) => list.filter((_, i) => i % Math.ceil(list.length / 14) === 0)
for (const [why, list] of Object.entries(dropped)) console.log(`\ndropped, ${why}\n  ${some(list).join("\n  ")}`)
for (const kind of kinds) console.log(`\nkept, ${kind}\n  ${some(kept.filter((r) => r.kind === kind && !isHeld(r.query)).map((r) => `${r.query}  -> ${r.truth.lat},${r.truth.lng}  [${r.source}]`)).join("\n  ")}`)
