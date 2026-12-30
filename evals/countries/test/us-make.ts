// node --max-old-space-size=8000 evals/countries/test/us-make.ts
//
// Writes datasets/packs/test-us/usa.jsonl, which is then copied beside this file. README.md says where each kind's truth comes from.
// Needs datasets/packs/test-us/us-areas.tsv: GeoNames' records of class A in the US, cut from datasets/geonames-all/allCountries.zip.
// Prints counts for both halves, and examples and problems from the tuning half only.
import { createHash } from "node:crypto"
import { createReadStream, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { cases, isHeld as isHeldOutside, moreCases } from "../../cases.ts"
import { fold } from "../../noise.ts"
import { distanceKm, loadPlaces } from "../../places.ts"
import { isHeld, type Row } from "./regional/rows.ts"

const DATA = new URL("../../../datasets/", import.meta.url).pathname
const NEAR = 25
const lines = (path: string) => readFileSync(DATA + path, "utf8").trimEnd().split("\n").map((l) => l.split("\t"))

type At = { lat: number; lng: number }
const km = (a: At, b: At) => distanceKm(a.lat, a.lng, b.lat, b.lng)
const median = (list: number[]) => list.toSorted((a, b) => a - b)[list.length >> 1]
const middle = (list: At[]): At => ({ lat: median(list.map((p) => p.lat)), lng: median(list.map((p) => p.lng)) })
const number = (seed: string) => createHash("sha256").update(`usa ${seed}`).digest().readUInt32LE()
const inOrder = <T>(list: T[], seed: (item: T) => string) => list.map((item) => ({ item, at: number(seed(item)) })).sort((a, b) => a.at - b.at).map((r) => r.item)
const pushTo = <T>(map: Map<string, T[]>, key: string, value: T) => map.get(key)?.push(value) ?? map.set(key, [value])

const STATES: Record<string, string> = {}
for (const [code, name] of lines("geonames/admin1CodesASCII.txt")) if (code.startsWith("US.")) STATES[code.slice(3)] = name === "Washington, D.C." ? "District of Columbia" : name
const AP: Record<string, string> = { AL: "Ala.", AZ: "Ariz.", AR: "Ark.", CA: "Calif.", CO: "Colo.", CT: "Conn.", DE: "Del.", FL: "Fla.", GA: "Ga.", IL: "Ill.", IN: "Ind.", KS: "Kan.", KY: "Ky.", LA: "La.", MD: "Md.", MA: "Mass.", MI: "Mich.", MN: "Minn.", MS: "Miss.", MO: "Mo.", MT: "Mont.", NE: "Neb.", NV: "Nev.", NH: "N.H.", NJ: "N.J.", NM: "N.M.", NY: "N.Y.", NC: "N.C.", ND: "N.D.", OK: "Okla.", OR: "Ore.", PA: "Pa.", RI: "R.I.", SC: "S.C.", SD: "S.D.", TN: "Tenn.", TX: "Tex.", VT: "Vt.", VA: "Va.", WA: "Wash.", WV: "W.Va.", WI: "Wis.", WY: "Wyo." }

// ---------- The two lists

type Zip = At & { code: string; name: string; state: string; county: string; country: string }
const zips: Zip[] = lines("geonames-postcodes/allCountries.txt")
  .filter((c) => (c[0] === "US" && STATES[c[4]]) || c[0] === "PR")
  .map((c) => ({ country: c[0], code: c[1], name: c[2], state: c[0] === "PR" ? "PR" : c[4], county: c[6], lat: +c[9], lng: +c[10] }))

type Settled = At & { id: string; name: string; names: string[]; state: string; county: string; population: number; code: string }
const settled: Settled[] = []
for await (const line of createInterface({ input: createReadStream(`${DATA}geonames-all/populated.tsv`) })) {
  const c = line.split("\t")
  if (!["US", "PR"].includes(c[8]) || /^PPL(Q|W|H|CH)$/.test(c[7])) continue
  settled.push({ id: c[0], name: c[1], names: [...new Set([c[1], c[2], ...c[3].split(",")].map(fold))].filter(Boolean), state: c[8] === "PR" ? "PR" : c[10], county: c[11], population: +c[14], lat: +c[4], lng: +c[5], code: c[7] })
}
const settledBy = new Map<string, Settled[]>()
for (const s of settled) for (const name of s.names) pushTo(settledBy, `${s.state}|${name}`, s)
const inCities500 = new Set(loadPlaces().map((p) => String(p.id)))

/** A name in the postcode file, once per state. */
type Town = At & { name: string; state: string; country: string; zips: Zip[]; population: number }
const zipsBy = Map.groupBy(zips, (z) => `${z.state}|${fold(z.name)}`)
/** Nothing else of this name in the state, or only places a tenth its size, so the words settle which one is meant. */
const settles = (state: string, name: string, at: At, population: number) => !(settledBy.get(`${state}|${fold(name)}`) ?? []).some((s) => km(s, at) > NEAR && s.population * 10 >= population)
const sizeNear = (state: string, name: string, at: At) => Math.max(0, ...(settledBy.get(`${state}|${fold(name)}`) ?? []).filter((s) => km(s, at) <= NEAR).map((s) => s.population))
const towns: Town[] = []
for (const list of zipsBy.values()) {
  const at = middle(list)
  const [{ name, state, country }] = list
  if (list.filter((z) => km(z, at) <= NEAR).length < list.length * 0.8 || !/^[A-Z][A-Za-z' .-]{2,30}$/.test(name)) continue
  const population = sizeNear(state, name, at)
  if (settles(state, name, at, population)) towns.push({ ...at, name, state, country, zips: list, population })
}
const onMainland = towns.filter((t) => t.country === "US")
console.log(`${zipsBy.size} names with their state in the postcode file, ${towns.length} of them clear`)

// ---------- Rows

const rows: Row[] = []
const seen = new Set<string>()
const taken: At[] = [] // Every generated place is used once, and never close to a hand-written one.
const isTaken = (at: At) => taken.some((t) => Math.abs(t.lat - at.lat) < 0.03 && km(t, at) < 3)
const dropped: Record<string, number> = {}
function add(kind: string, query: string, at: At, source: string, reach = NEAR, country = "US") {
  // Not folded, because "DC" and "D.C." are different things to read.
  if (seen.has(query)) return (dropped["same text twice"] = (dropped["same text twice"] ?? 0) + 1)
  seen.add(query)
  rows.push({ group: "usa", country, kind, query, lat: +at.lat.toFixed(4), lng: +at.lng.toFixed(4), km: Math.ceil(Math.max(NEAR, reach)), source })
}

// ---------- Written by hand: "<search> = <town>, <state>[,<km>]" or "<search> = <lat>,<lng>[,<km>]"

let heading = ""
const problems: string[] = []
const byHand: At[] = []
for (const line of readFileSync(new URL("us-written.txt", import.meta.url), "utf8").split("\n")) {
  if (line.startsWith("# ")) heading = line.slice(2)
  if (!line.includes(" = ")) continue
  const [query, target] = line.split(" = ")
  const point = /^(-?[\d.]+),(-?[\d.]+)(?:,(\d+))?$/.exec(target)
  if (point) {
    const at = { lat: +point[1], lng: +point[2] }
    byHand.push(at)
    add(heading, query, at, "written by hand, point from memory", +(point[3] ?? NEAR), heading.startsWith("Puerto") ? "PR" : "US")
    continue
  }
  const [, name, state, reach] = /^(.+), ([A-Z]{2})(?:,(\d+))?$/.exec(target)!
  const listed = zipsBy.get(`${state}|${fold(name)}`)
  const centre = listed && middle(listed)
  const post = centre && listed.filter((z) => km(z, centre) <= NEAR).length >= listed.length * 0.8 ? centre : undefined
  const [best, next] = (settledBy.get(`${state}|${fold(name)}`) ?? []).toSorted((a, b) => b.population - a.population)
  const settlement = best && !(next && km(best, next) > NEAR && next.population * 3 > best.population) ? best : undefined
  // A few large cities reach further than 25 km from the middle of their ZIP codes (Anchorage, Jacksonville).
  if (post && settlement && km(post, settlement) > NEAR && settlement.population < 50_000) { problems.push(`${line}: the lists are ${Math.round(km(post, settlement))} km apart`); continue }
  const at = post && !(settlement && km(post, settlement) > NEAR) ? post : settlement
  if (!at) { problems.push(`${line}: in neither list`); continue }
  byHand.push(at)
  add(heading, query, at, at === post ? "written by hand, place from postcodes" : "written by hand, place from GeoNames", +(reach ?? NEAR), state === "PR" ? "PR" : "US")
}
taken.push(...byHand)

// ---------- Generated

const POST = "postcodes"
type Form<T> = (t: T, n: number) => string
function generate<T extends At>(kind: string, count: number, from: T[], seed: (t: T) => string, forms: Form<T>[], source: string, truth: (t: T) => At = (t) => t, country = "US") {
  let made = 0
  for (const t of inOrder(from, (t) => `${kind} ${seed(t)}`)) {
    if (made === count) return
    const at = truth(t)
    if (isTaken(at)) continue
    const before = rows.length
    add(kind, forms[made % forms.length](t, number(`n ${seed(t)}`)), at, source, NEAR, country)
    if (rows.length === before) continue
    taken.push(at)
    made++
  }
  console.log(`only ${made} of ${count} for "${kind}"`)
}
/** Half drawn from towns of 10,000 or more, because that's where most searches are, and half evenly from every post office. */
const town = (kind: string, count: number, forms: Form<Town>[], from = onMainland, source = POST) => {
  const seed = (t: Town) => `${t.state}${t.name}`
  generate(kind, count / 2, from.filter((t) => t.population >= 10_000), seed, forms, source)
  generate(kind, count / 2, from.filter((t) => t.population < 10_000), seed, forms, source)
}
const long = (t: { state: string }) => STATES[t.state]

const statesWith = new Map<string, Set<string>>()
for (const t of [...zips.map((z) => ({ name: z.name, state: z.state })), ...settled.filter((s) => s.population >= 1000)]) (statesWith.get(fold(t.name)) ?? statesWith.set(fold(t.name), new Set()).get(fold(t.name))!).add(t.state)
const sharing = (t: Town) => statesWith.get(fold(t.name))!.size

// Scarce kinds first, since every place is used once.
town("shared name, only the state tells", 240, [(t) => `${t.name}, ${t.state}`, (t) => `${t.name} ${t.state}`, (t) => `${t.name}, ${long(t)}`, (t) => `${t.name} ${long(t)}`], onMainland.filter((t) => sharing(t) >= 6))
town("city and state, short", 240, [(t) => `${t.name}, ${t.state}`, (t) => `${t.name} ${t.state}`, (t) => `${t.name}, ${t.state}, USA`, (t) => `${t.name.toUpperCase()}, ${t.state}`, (t) => `${t.name},${t.state}`, (t) => `${t.name}, ${t.state.toLowerCase()}`])
town("city and state in full", 200, [(t) => `${t.name}, ${long(t)}`, (t) => `${t.name}, ${long(t)}, USA`, (t) => `${t.name} ${long(t)}`, (t) => `${t.name}, ${long(t)}, United States`])
town("city and state, old abbreviation", 100, [(t) => `${t.name}, ${AP[t.state]}`, (t) => `${t.name} ${AP[t.state].replaceAll(".", "")}`], onMainland.filter((t) => AP[t.state]))
town("lower case, no commas", 200, [(t) => `${t.name} ${t.state}`.toLowerCase(), (t) => `${t.name} ${long(t)}`.toLowerCase(), (t) => `${t.name} ${t.state} usa`.toLowerCase()])

const zipSeed = (z: Zip) => z.code
const onLand = zips.filter((z) => z.country === "US" && /^[A-Z][A-Za-z' .-]{2,30}$/.test(z.name))
const plusFour = (z: Zip, n: number) => `${z.code}-${String(1000 + (n % 8999))}`
generate("ZIP alone", 160, onLand, zipSeed, [(z) => z.code, (z) => z.code, (z) => z.code, plusFour], POST)
generate("ZIP with the state or country", 120, onLand, zipSeed, [(z) => `${z.code}, USA`, (z) => `${z.state} ${z.code}`, (z) => `${z.code} ${z.state}`, (z) => `zip code ${z.code}`, (z) => `${z.code} United States`], POST)
generate("city with ZIP", 200, onLand, zipSeed, [(z) => `${z.name}, ${z.state} ${z.code}`, (z) => `${z.name} ${z.code}`, (z) => `${z.name} ${z.state} ${z.code}`, (z) => `${z.code} ${z.name}`, (z) => `${z.name}, ${long(z)} ${z.code}`], POST)
// Many street names are also towns or states, as they are in life.
const STREETS = ["Main St", "N Elm Street", "SW 8th Ave", "Martin Luther King Jr Blvd", "County Road 12", "Washington Ave", "Pennsylvania Avenue", "State Route 9", "Broadway", "W 42nd St", "Highway 61", "Lincoln Dr", "Oak Ridge Rd", "S Jackson St", "Lakeview Ct", "Old Dallas Hwy", "Church Street", "E 5th St", "Park Pl", "Sunset Blvd"]
const street = (n: number) => `${1 + (n % 9800)} ${STREETS[(n >>> 8) % STREETS.length]}`
generate("street address with ZIP", 220, onLand, zipSeed, [
  (z, n) => `${street(n)}, ${z.name}, ${z.state} ${z.code}`,
  (z, n) => `${street(n)}, Apt ${1 + (n % 40)}${"ABCD"[n % 4]}, ${z.name}, ${z.state} ${z.code}`,
  (z, n) => `${street(n)} ${z.name} ${z.state} ${z.code}`,
  (z, n) => `${street(n)}, ${z.name}, ${z.state} ${plusFour(z, n)}, USA`,
  (z, n) => `${street(n)}, Suite ${100 + (n % 900)}, ${z.name}, ${long(z)} ${z.code}`,
  (z, n) => `P.O. Box ${1 + (n % 4000)}, ${z.name}, ${z.state} ${z.code}`,
], POST)
town("street address without ZIP", 160, [(t, n) => `${street(n)}, ${t.name}, ${t.state}`, (t, n) => `${street(n)}, ${t.name}, ${long(t)}`, (t, n) => `${street(n)} ${t.name} ${t.state}`.toLowerCase(), (t, n) => `${street(n)}, ${t.name}, ${t.state}, USA`] as Form<Town>[])

const FULL = "GeoNames' full list"
const posted = (s: Settled) => s.names.some((name) => (zipsBy.get(`${s.state}|${name}`) ?? []).some((z) => km(z, s) <= NEAR))
const TRACT = /\d|mobile|trailer|\bpark$|estates?$|subdivision|acres|condominium|apartment|village green|addition|manor|colonia|camp\b|\(/i
const PLAIN = /^[A-Z][A-Za-z' .-]{2,28}$/
const seed = (s: Settled) => s.id
const withState: Form<Settled>[] = [(s) => `${s.name}, ${s.state}`, (s) => `${s.name}, ${long(s)}`, (s) => `${s.name} ${s.state}`, (s) => `${s.name}, ${s.state}, USA`]
const mainland = settled.filter((s) => STATES[s.state] && PLAIN.test(s.name) && !TRACT.test(s.name))
const areas = lines("packs/test-us/us-areas.tsv")
const counties = new Map(areas.filter((c) => c[7] === "ADM2").map((c) => [`${c[10]}|${c[11]}`, { name: c[1], lat: +c[4], lng: +c[5] }]))
const countyOf = (s: { state: string; county: string }) => counties.get(`${s.state}|${s.county}`)?.name
const unique = (s: Settled) => settles(s.state, s.name, s, s.population)
generate("small unincorporated place", 200, mainland.filter((s) => s.code === "PPL" && !inCities500.has(s.id) && !posted(s) && unique(s) && countyOf(s)), seed, [...withState, (s) => `${s.name}, ${countyOf(s)}, ${s.state}`], FULL)
generate("census place or suburb without a post office", 160, mainland.filter((s) => s.code === "PPL" && inCities500.has(s.id) && !posted(s) && unique(s)), seed, withState, "GeoNames cities500")

const large = settled.filter((s) => s.population >= 100_000 && s.code !== "PPLX" && STATES[s.state])
const cityOf = (s: Settled) => large.filter((c) => c.state === s.state && km(c, s) < 4 + Math.sqrt(c.population) / 80).sort((a, b) => km(a, s) / Math.sqrt(a.population) - km(b, s) / Math.sqrt(b.population))[0]
const bare = (s: Settled) => s.name.replace(/ City$/, "")
generate("neighbourhood and city", 200, mainland.filter((s) => s.code === "PPLX" && (s.names.length > 1 || s.population > 0) && cityOf(s)), seed, [(s) => `${s.name}, ${bare(cityOf(s))}`, (s) => `${s.name}, ${bare(cityOf(s))}, ${s.state}`, (s) => `${s.name} ${bare(cityOf(s))}`, (s) => `${s.name}, ${bare(cityOf(s))}, ${long(s)}`], FULL)

// ---------- Counties. The middle and the reach come from the county's ZIP codes, and GeoNames' own point and the seat have to lie within that reach.
let elsewhere = 0
const seats = new Map(settled.filter((s) => s.code === "PPLA2").map((s) => [`${s.state}|${s.county}`, s]))
const zipCounty = Map.groupBy(lines("geonames-postcodes/allCountries.txt").filter((c) => c[0] === "US" && STATES[c[4]]), (c) => `${c[4]}|${c[6]}`)
const countyRows = [...counties].flatMap(([key, county]) => {
  const list = (zipCounty.get(key) ?? []).map((c) => ({ lat: +c[9], lng: +c[10] }))
  if (!list.length || !/ (County|Parish|Borough|Census Area)$/.test(county.name)) return []
  const at = middle(list)
  const distances = list.map((p) => km(p, at)).sort((a, b) => a - b)
  const reach = Math.max(NEAR, distances[Math.floor(distances.length * 0.9)])
  const seat = seats.get(key)
  if (km(county, at) > reach || (seat && km(seat, at) > reach)) return elsewhere++, []
  return [{ ...at, name: county.name, state: key.slice(0, 2), reach }]
})
console.log(`${countyRows.length} counties, ${elsewhere} left out because GeoNames' point or the seat is out of reach of the ZIP codes' middle`)
const COUNTY: Form<(typeof countyRows)[0]>[] = [(c) => `${c.name}, ${c.state}`, (c) => `${c.name}, ${long(c)}`, (c) => `${c.name} ${c.state}`.toLowerCase(), (c) => `${c.name}, ${c.state}, USA`]
for (const [i, c] of inOrder(countyRows, (c) => `county ${c.state}${c.name}`).slice(0, 200).entries()) add("county", COUNTY[i % 4](c, 0), c, "postcodes in the county", c.reach)

// ---------- Townships, which are areas of their own in the Midwest and the Middle Atlantic
const townships = areas.filter((c) => c[7] === "ADM3" && /^Township of [A-Z][A-Za-z' .-]+$/.test(c[1]) && STATES[c[10]] && counties.has(`${c[10]}|${c[11]}`)).map((c) => ({ id: c[0], name: c[1].slice(12), state: c[10], county: c[11], lat: +c[4], lng: +c[5] }))
generate("township with its county", 120, townships, (t) => t.id, [(t) => `${t.name} Township, ${countyOf(t)}, ${t.state}`, (t) => `${t.name} Twp, ${countyOf(t)}, ${long(t)}`, (t) => `Township of ${t.name}, ${countyOf(t)}, ${t.state}`], FULL)

// ---------- States on their own. The two that are also cities stay out.
for (const [state, list] of Map.groupBy(zips.filter((z) => z.country === "US"), (z) => z.state)) {
  if (["NY", "WA", "DC", "AK", "HI"].includes(state)) continue
  const at = middle(list)
  const reach = list.map((z) => km(z, at)).sort((a, b) => a - b)[Math.floor(list.length * 0.9)]
  add("state alone", STATES[state], at, "postcodes in the state", reach)
  add("state alone", number(state) % 2 ? `${STATES[state]}, USA` : `State of ${STATES[state]}`, at, "postcodes in the state", reach)
}

// ---------- Puerto Rico, from its own postcode file
const island = towns.filter((t) => t.country === "PR")
const accents = (t: Town) => settledBy.get(`PR|${fold(t.name)}`)?.[0]?.name ?? t.name
for (const [i, t] of inOrder(island, (t) => t.name).entries()) {
  const n = number(t.name)
  const forms = [`${accents(t)}, PR`, `${t.name}, Puerto Rico`, `${t.name} PR ${t.zips[0].code}`, `${1 + (n % 200)} Calle ${["Luna", "San José", "Muñoz Rivera", "Betances"][n % 4]}, ${accents(t)}, PR ${t.zips[0].code}`, `${t.name.toLowerCase()} puerto rico`, t.zips[0].code]
  add("Puerto Rico", forms[i % 6], t, POST, NEAR, "PR")
  add("Puerto Rico", forms[(i + 1) % 6], t, POST, NEAR, "PR")
}

// ---------- Real searches from other geocoders' tests: their tuning half only, and only the places that fall in our tuning half too
const american = loadPlaces()
const nearest = (at: At) => american.filter((p) => Math.abs(p.lat - at.lat) < 0.5 && Math.abs(p.lng - at.lng) < 0.7).sort((a, b) => km(a, at) - km(b, at))[0]
let real = 0
for (const c of [...cases, ...moreCases()]) {
  if (isHeldOutside(c.query) || c.kind.startsWith("reverse") || c.kind === "airport" || c.kind.startsWith("French")) continue
  if (!(c.truth.lat > 18 && c.truth.lat < 72 && c.truth.lng < -66) || nearest(c.truth)?.country !== "US") continue
  const row = { lat: +c.truth.lat.toFixed(4), lng: +c.truth.lng.toFixed(4) } as Row
  if (isHeld(row)) continue
  real++
  add("real search from other geocoders' tests", c.query, c.truth, "datasets/outside, tuning half", c.truth.km)
}
console.log(`${real} real searches`)

// ---------- The second route for points from memory: a settlement of the same name near by, and the nearest town in the state that the text names
const anyName = new Map<string, Settled[]>()
for (const s of settled) for (const name of s.names) pushTo(anyName, name, s)
const typed = rows.filter((r) => r.source === "written by hand, point from memory" && r.km <= 35)
const doubts: string[] = []
let confirmed = 0
for (const r of typed) {
  const name = fold(r.query.split(/,| in /)[0]).replace(/^the /, "")
  const same = [name, name.replace(/ (reservation|nation|pueblo)$/, "")].flatMap((n) => anyName.get(n) ?? []).map((s) => km(s, r)).sort((a, b) => a - b)[0]
  const state = /[, ]([A-Z]{2})$/.exec(r.query)?.[1]
  const near = nearest(r)
  if (same !== undefined && same <= 15) confirmed++
  if ((same !== undefined && same > 15) || (state && STATES[state] && near && near.region !== state && km(near, r) > 1)) doubts.push(`${r.query} ${r.lat},${r.lng}: nearest of that name ${same?.toFixed(0)} km, nearest town ${near?.name}, ${near?.region}`)
}
console.log(`Points from memory: ${confirmed} of ${typed.length} have a settlement of the same name within 15 km. To be looked at:\n  ${doubts.join("\n  ")}`)

// ---------- Checks, then the file
if (rows.length < 1200) throw Error(`only ${rows.length} rows`)
if (rows.some((r) => !(Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) || !r.query.trim() || /undefined|NaN/.test(r.query))) throw Error("broken row")
mkdirSync(`${DATA}packs/test-us`, { recursive: true })
writeFileSync(`${DATA}packs/test-us/usa.jsonl`, rows.map((r) => JSON.stringify(r)).join("\n") + "\n")
const tuning = rows.filter((r) => !isHeld(r))
const kinds = [...new Set(rows.map((r) => r.kind))]
console.table(Object.fromEntries(kinds.map((k) => [k, { all: rows.filter((r) => r.kind === k).length, tuning: tuning.filter((r) => r.kind === k).length }])))
console.log(rows.length, "rows,", tuning.length, "tuning.", dropped, Object.fromEntries([...Map.groupBy(rows, (r) => r.source)].map(([k, l]) => [k, l.length])))
console.log(`Written by hand and left out\n  ${problems.join("\n  ")}`)
for (const k of kinds) console.log(`\n${k}\n  ${tuning.filter((r) => r.kind === k).filter((_, i) => i % 7 === 0).slice(0, 14).map((r) => `${r.query}  -> ${r.lat},${r.lng}, ${r.km} km`).join("\n  ")}`)
