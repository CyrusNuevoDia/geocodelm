// node extras/areas/test/rows.ts
//
// Writes data/areas-test/{areas.json,tuning.jsonl,held.jsonl}. Builders: read tuning.jsonl and the README, not this file or everyday.json,
// because half of what's written out here is in the held half.
//
// What counts as a fair answer, written at 14:43 on 2026-12-24, before any package was scored:
// - Text is taken to mean everything that carries it as a name in GeoNames, unless something far bigger does too.
// - A country that carries the name is always fair.
// - A region is fair with at least a tenth of the people of the biggest such country, and a twentieth of the biggest region or town.
// - A town is fair with at least a tenth of the people of the biggest such country, and a twentieth of the biggest region or town.
//   It also needs 50,000 people, or to lie in one of the areas that carry the name.
// - With a country given, only what lies in that country counts.
import { createHash } from "node:crypto"
import { globSync, readFileSync, writeFileSync } from "node:fs"
import { isHeld } from "../../../bench/cases.ts"
import { distanceKm, loadPlaces, type Place } from "../../../bench/places.ts"
import { nothing, notations, postcodes } from "./coordinates.ts"
import { DATA, fold, OUT, type Area, type Fair, type Options, type Row } from "./shared.ts"

const TOWN_KM = 25
// Coordinates are exact as typed. This leaves room for rounding a second of arc.
const POINT_KM = 0.05

const lines = (path: string) => readFileSync(path, "utf8").trimEnd().split("\n")
const hash = (key: string) => createHash("sha256").update(key).digest()
const chance = (key: string) => (hash(key).readUInt32BE(0) + 0.5) / 2 ** 32
/** n of the items, picked by hash. With weights, heavier ones are likelier (Efraimidis and Spirakis). */
const sample = <T>(items: T[], n: number, key: (t: T) => string, weight: (t: T) => number = () => 1) =>
  items.map((t) => [Math.log(chance(key(t))) / Math.max(weight(t), 1e-9), t] as const).sort((a, b) => b[0] - a[0]).slice(0, n).map(([, t]) => t)

// --- Areas and towns, by name ---

type Full = Area & { code: string; main: string; aliases: string[]; lat: number; lng: number; population: number }
const countryNames = new Map(lines(`${DATA}/geonames/countryInfo.txt`).filter((l) => !l.startsWith("#")).map((l) => l.split("\t")).map((c) => [c[0], { name: c[4], iso3: c[1] }]))
const regionNames = new Map(lines(`${DATA}/geonames/admin1CodesASCII.txt`).map((l) => l.split("\t")).map((c) => [c[0], c[1]]))

const areas: Full[] = []
for (const line of lines(`${OUT}/areas.tsv`)) {
  const c = line.split("\t")
  const kind = c[7] === "ADM1" ? "region" : "country"
  const code = kind === "region" ? `${c[8]}.${c[10]}` : c[8]
  // Three empty stretches of Australian sea and coast are filed beside countries.
  if (kind === "country" && c[8] === "AU" && c[7] === "TERR") continue
  const main = (kind === "region" ? regionNames.get(code) : countryNames.get(code)?.name) ?? c[1]
  const aliases = [...new Set([c[1], c[2], ...c[3].split(",")].filter(Boolean))]
  areas.push({
    id: +c[0], kind, country: c[8], ...(kind === "country" && c[7] !== "PCLI" && { territory: true as const }),
    names: [...new Set([main, ...aliases].map(fold))].filter(Boolean),
    code, main, aliases, lat: +c[4], lng: +c[5], population: +c[14],
  })
}
const byId = new Map(areas.map((a) => [a.id, a]))
const areasNamed = Map.groupBy(areas.flatMap((a) => a.names.map((n) => [n, a] as const)), ([n]) => n)
const places = loadPlaces()
const townsNamed = new Map<string, Place[]>()
for (const p of places) for (const n of new Set([p.name, p.ascii, ...p.aliases].map(fold))) townsNamed.get(n)?.push(p) ?? townsNamed.set(n, [p])

// Where the rule above gives an answer nobody typing the word means.
const COUNTRY_ONLY = new Set(["mexico"]) // not the State of México

const townFair = (p: Place): Fair => ({ kind: "town", country: p.country, name: p.name, lat: p.lat, lng: p.lng, km: TOWN_KM })
function fairFor(text: string, country?: string) {
  const name = fold(text)
  const inside = (x: { country: string }) => !country || x.country === country
  const bearers = (areasNamed.get(name) ?? []).map(([, a]) => a).filter(inside)
  const towns = (townsNamed.get(name) ?? []).filter(inside)
  const countries = bearers.filter((a) => a.kind === "country")
  const top = Math.max(0, ...countries.map((a) => a.population))
  const next = Math.max(0, ...bearers.filter((a) => a.kind === "region").map((a) => a.population), ...towns.map((p) => p.population))
  const bigEnough = (x: { population: number }) => x.population >= top / 10 && x.population >= next / 20
  const only = COUNTRY_ONLY.has(name) && countries.length > 0
  const regions = only ? [] : bearers.filter((a) => a.kind === "region" && bigEnough(a))
  const home = new Set(bearers.map((a) => a.code))
  return {
    areas: [...countries, ...regions].sort((a, b) => b.population - a.population),
    towns: only ? [] : towns.filter((p) => bigEnough(p) && (p.population >= 50_000 || home.has(p.country) || home.has(`${p.country}.${p.region}`))),
  }
}

// --- Rows ---

const rows = new Map<string, Row>()
let merged = 0
function add(row: Row) {
  const key = JSON.stringify([/\p{L}/u.test(row.query) ? fold(row.query) : row.query, row.options ?? null])
  if (rows.has(key)) return void merged++
  rows.set(key, row)
}
/** One name, with every fair reading of it. Names shared with a fair town go in a kind of their own. */
function ask(kind: string, query: string, area: Full, name = query, options?: Options, country?: string) {
  const fair = fairFor(name, country)
  if (!fair.areas.includes(area)) return false
  add({
    kind: fair.towns.length && !kind.startsWith("Pelias") ? "town or area, either is fair" : kind,
    query, options, group: String(area.id), fair: [...fair.areas.map((a) => ({ area: a.id })), ...fair.towns.map(townFair)],
  })
  return true
}

// Pelias first, so that a search it shares with GeoNames counts as Pelias's.
const pelias = { rows: 0, inTheTenFiles: 0, skipped: {} as Record<string, number> }
const LAYERS = /^(country|dependency|region|macroregion)$/
const seen = new Set<string>()
for (const path of [...globSync(`${DATA}/outside/pelias/*.json`).sort(), ...globSync(`${DATA}/outside/full/pelias/test_cases/*.json`).sort()]) {
  if (/autocomplete|reverse|structured|boundary|focus/.test(path.split("/").at(-1)!)) continue
  for (const test of JSON.parse(readFileSync(path, "utf8")).tests ?? []) {
    const want = [test.expected?.properties ?? []].flat()[0]
    const layer = want?.layer ?? /whosonfirst:(\w+):/.exec(want?.gid ?? "")?.[1]
    if (typeof test.in?.text !== "string" || !LAYERS.test(layer ?? "") || !want.name) continue
    const skip = (why: string) => void (pelias.skipped[why] = (pelias.skipped[why] ?? 0) + 1)
    const id = `${test.in.text}|${want.name}`
    if (seen.has(id)) continue
    seen.add(id)
    if (Object.keys(test.in).some((k) => /^(boundary|focus)/.test(k))) { skip("leans on more than the text"); continue }
    const code = [...countryNames].find(([, c]) => c.iso3 === want.country_a)?.[0]
    const named = (areasNamed.get(fold(want.name)) ?? []).map(([, a]) => a)
    const area = named.filter((a) => (/country|dependency/.test(layer) ? a.kind === "country" : a.kind === "region" && (!code || a.country === code)))
    if (area.length !== 1) { skip("no single GeoNames area with the expected name"); continue }
    // "seattle, canada" expects Canada there, which is a fallback and not an answer.
    const [first, ...rest] = test.in.text.split(",")
    if (!area[0].names.includes(fold(first)) && !area[0].names.includes(fold(test.in.text)) && fold(test.in.text).toUpperCase() !== countryNames.get(area[0].code)?.iso3) { skip("asks for something else"); continue }
    const fair = rest.length ? { areas: area, towns: fairFor(first, area[0].country).towns } : fairFor(test.in.text)
    add({
      kind: "Pelias, countries and regions", query: test.in.text, group: String(area[0].id),
      fair: [{ area: area[0].id }, ...fair.areas.filter((a) => a !== area[0]).map((a) => ({ area: a.id })), ...fair.towns.map(townFair)],
    })
    pelias.rows++
    if (!path.includes("/full/")) pelias.inTheTenFiles++
  }
}

const everyday: [string, ...string[]][] = JSON.parse(readFileSync(new URL("everyday.json", import.meta.url), "utf8"))
for (const [query, ...targets] of everyday) {
  const fair = targets.map((target): Fair => {
    const [kind, code, name] = target.split(":")
    if (kind === "town") return townFair(places.find((p) => p.country === code && fold(p.name) === fold(name)) ?? fail(`no town ${target}`))
    const found = areas.filter((a) => (name ? a.kind === "region" && a.country === kind && fold(a.main) === fold(name) : a.kind === "country" && a.country === kind))
    return { area: (found[0] ?? fail(`no area ${target}`)).id }
  })
  add({ kind: fair.some((f) => "kind" in f) ? "town or area, either is fair" : "everyday names and abbreviations", query, group: "area" in fair[0] ? String(fair[0].area) : query, fair })
}
function fail(why: string): never {
  throw new Error(why)
}

const people = (a: Full) => a.population
const byKey = (salt: string) => (a: Full) => `areas:${salt}:${a.id}`
const countries = areas.filter((a) => a.kind === "country" && a.population > 0)
const regions = areas.filter((a) => a.kind === "region" && a.population > 0)
for (const a of countries) ask("country, English name", a.main, a)
for (const a of sample(countries, 120, byKey("iso3"))) add({ kind: "country, three-letter code", query: countryNames.get(a.code)!.iso3, group: String(a.id), fair: [{ area: a.id }] })

// GeoNames mixes in codes ("DEG") and machine romanisations ("churingen zhou"), which nobody types.
const isLatin = (s: string) => /^[\p{Script=Latin}\p{M}\p{P}\p{Zs}]+$/u.test(s)
const typed = (a: Full) => a.aliases.filter((n) => n !== a.main && fold(n) !== fold(a.main) && !/[\d()/]/.test(n) && (isLatin(n) ? n.length > 3 && /^\p{Lu}/u.test(n) && n !== n.toUpperCase() : [...n].length > 1 && !/\p{Script=Latin}/u.test(n)))
const other = (a: Full, latin: boolean, n: number, salt: string) => sample(typed(a).filter((x) => isLatin(x) === latin), n, (x) => `areas:${salt}:${a.id}:${x}`)
for (const a of countries) for (const n of other(a, true, 2, "latin")) ask("country, other names in Latin letters", n, a)
for (const a of countries) for (const n of other(a, false, 2, "script")) ask("country, other scripts", n, a)

for (const a of sample(regions, 500, byKey("even"))) ask("region, main name, evenly", a.main, a)
for (const a of sample(regions, 500, byKey("weighted"), people)) ask("region, main name, by population", a.main, a)
for (const a of sample(regions, 700, byKey("latin"), people)) for (const n of other(a, true, 1, "latin")) ask("region, other names in Latin letters", n, a)
for (const a of sample(regions, 700, byKey("script"), people)) for (const n of other(a, false, 1, "script")) ask("region, other scripts", n, a)
for (const a of sample(regions, 500, byKey("with"), people)) ask("region with its country", `${a.main}, ${countryNames.get(a.country)!.name}`, a, a.main, undefined, a.country)

// Names that several countries have an area for: only the hint can settle these.
const shared = areas.filter((a) => a.population > 0 && new Set((areasNamed.get(fold(a.main)) ?? []).map(([, b]) => b.country)).size > 1)
for (const a of sample(shared, 250, byKey("country"))) ask("shared name with a country given", a.main, a, a.main, { country: a.country }, a.country)
for (const a of sample(shared, 250, byKey("near"))) {
  const seat = places.find((p) => p.country === a.country && (a.kind === "country" || `${p.country}.${p.region}` === a.code))
  if (!seat || !fairFor(a.main).areas.some((b) => b.country !== a.country)) continue
  ask("shared name with a position given", a.main, a, a.main, { near: { lat: seat.lat, lng: seat.lng } }, a.country)
}

// Towns that no area shares a name with. An answer with areas in it mustn't lose these.
const free = places.filter((p) => p.population >= 100_000 && !areasNamed.has(fold(p.name)) && townsNamed.get(fold(p.name))![0] === p)
for (const p of sample(free, 400, (p) => `areas:town:${p.id}`, (p) => p.population)) add({ kind: "towns stay towns", query: p.name, group: `town ${p.id}`, fair: fairFor(p.name).towns.map(townFair) })
for (const p of sample(free, 300, (p) => `areas:town in region:${p.id}`, (p) => p.population)) {
  const region = regionNames.get(`${p.country}.${p.region}`)
  if (region) add({ kind: "town with its region or country", query: `${p.name}, ${chance(`side:${p.id}`) < 0.5 ? region : countryNames.get(p.country)!.name}`, group: `town ${p.id}`, fair: [townFair(p)] })
}

// Positions near towns, as many in each quarter of the globe, because signs are where parsers go wrong.
const quarter = (p: Place) => `${p.lat < 0}${p.lng < 0}`
const spots = [...Map.groupBy(places, quarter)].sort().map(([, ps]) => ps)
for (const { kind, name, round, write } of notations)
  for (let i = 0; i < 32; i++) {
    const near = spots[i % 4]
    const p = near[Math.floor(chance(`areas:point:${kind}:${name}:${i}`) * near.length)]
    const [lat, lng] = [p.lat + chance(`lat:${kind}:${name}:${i}`) * 0.08 - 0.04, p.lng + chance(`lng:${kind}:${name}:${i}`) * 0.08 - 0.04].map(round)
    const query = write(lat, lng)
    add({ kind: `coordinates: ${kind}`, notation: name, query, group: query, fair: [{ kind: "point", lat, lng, km: POINT_KM }] })
  }
for (const [kind, allow, forms] of [["numbers that name nothing", "null", nothing], ["postcodes, not read as a point", "no point", postcodes]] as const)
  for (const [name, write] of Object.entries(forms))
    for (let i = 0; i < 24; i++) {
      let draws = 0
      const query = write((n) => Math.floor(chance(`areas:number:${name}:${i}:${draws++}`) * n))
      add({ kind, notation: name, query, group: query, fair: [], allow })
    }

// --- Boxes from Overture, for the middle and the extent ---

const boxes = lines(`${OUT}/overture.jsonl`).map((l) => JSON.parse(l) as { level: string; subtype: string; country: string; admin1: string[]; km2: number; box: number[] })
const boxOf = new Map<string, number[]>()
// Largest first, and one GeoNames region to one outline, so a split or merged region gets no box rather than a wrong one.
for (const b of boxes.sort((a, b) => b.km2 - a.km2)) {
  const code = b.level === "country" ? b.country : b.admin1.length === 1 ? b.admin1[0] : ""
  if (code && !boxOf.has(code)) boxOf.set(code, b.box)
}

const all = [...rows.values()].map((r) => ({ ...r, fair: r.fair.map((f) => ("lat" in f && f.kind === "town" ? { ...f, lat: +f.lat.toFixed(4), lng: +f.lng.toFixed(4) } : f)) }))
const used = new Set(all.flatMap((r) => r.fair.flatMap((f) => ("area" in f ? [f.area] : []))))
writeFileSync(`${OUT}/areas.json`, JSON.stringify(areas.filter((a) => used.has(a.id)).map(({ id, kind, country, territory, names, code, main, lat, lng }) => ({ id, kind, country, territory, code, main, lat, lng, names, box: boxOf.get(code) }))))
// The bench's own rule, so a Pelias search held there is held here too.
for (const half of ["tuning", "held"]) writeFileSync(`${OUT}/${half}.jsonl`, all.filter((r) => isHeld(r.query) === (half === "held")).map((r) => JSON.stringify(r) + "\n").join(""))

const kinds = Map.groupBy(all, (r) => r.kind)
console.log(`${all.length} rows, ${merged} repeats dropped, ${used.size} areas, ${[...used].filter((id) => boxOf.has(byId.get(id)!.code)).length} with an outline`)
for (const [kind, rs] of kinds) console.log(kind.padEnd(44), String(rs.length).padStart(5), "tuning", rs.filter((r) => !isHeld(r.query)).length, "areas", new Set(rs.map((r) => r.group)).size)
console.log("Pelias:", JSON.stringify(pelias))
for (const name of ["New York", "Luxembourg", "Québec", "Georgia", "Mexico", "Singapore", "Granada"]) {
  const fair = fairFor(name)
  console.log(name, "->", [...fair.areas.map((a) => `${a.kind} ${a.main} (${a.country})`), ...fair.towns.map((p) => `town ${p.name} (${p.country})`)].join(", "))
}
if (distanceKm(0, 0, 0, 1) < 111) throw new Error("distance is off")
