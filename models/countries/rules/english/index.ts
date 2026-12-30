import { existsSync, readFileSync } from "node:fs"
import type { RulesByCountry, Source } from "../../engine/rules.ts"
import { BOTH, NOISE, STREETS, WORDS } from "./words.ts"

const DATA = new URL("../../../../datasets/packs/english/", import.meta.url)
const list = (text: string, by: string | RegExp = "|") => text.split(by).filter(Boolean)
/** Turns "short=long|other" around: which extra names each place gets. */
function byPlace(names: Record<string, string>) {
  const extra = new Map<string, string[]>()
  for (const [name, places] of Object.entries(names)) for (const place of list(places)) extra.set(place, [...(extra.get(place) ?? []), name])
  return extra
}

const FORMAL = /^(?:the )?(?:(?:royal |metropolitan |london |charter |unorganized )?(?:city and county|city and borough|county|city|borough|district|municipality|town|township|village|plantation|territory|shire|state|council) of )(?:the )?/i
/** "Borough of Halton", "Caerphilly County Borough", "Highland Council": the name that people use. */
const plain = (name: string) => name.replace(/ \(.*\)$/, "").replace(FORMAL, "").replace(/ (?:county borough|council)$/i, "")
const joined = (name: string) => plain(name).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\bsaint\b/g, "st").replace(/[^\p{L}\p{N}]+/gu, "")

const rows = (country: string) => {
  const file = new URL(`places-${country}.tsv`, DATA)
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => l.split("\t")) : []
}
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180)) * 111.2

/** GeoNames files these as land and not as settlements, but people give them as places: reserves, rural localities, regions, islands, airports. */
const LAND: Record<string, RegExp> = {
  US: /^(?:RGN|RESV)$/, CA: /^(?:RGN|RESV|LCTY|AREA)$/, AU: /^(?:RGN|RESV|LCTY|AREA)$/, NZ: /^(?:RGN|RESV|LCTY|AREA)$/, GB: /^(?:RGN|LCTY|AREA)$/, IE: /^(?:RGN|LCTY|AREA)$/,
}
const isKnown = (c: string[]) => +c[14] > 0 || list(c[3], ",").length > 2
function landOf(country: string): Source[] {
  return rows(country).filter((c) => {
    if (/historical/.test(c[1])) return false
    // Tens of thousands of islands have nothing but a name. Those that someone lives on or writes about have more in GeoNames.
    if (/^(?:ISL|ISLS|PEN)$/.test(c[7])) return isKnown(c)
    if (/^AIR[PB]$/.test(c[7])) return /airport|air|field|base/i.test(c[1])
    return LAND[country].test(c[7]) || (c[7] === "PRK" && /National Park$/.test(c[1]))
  }).map((c) => ({
    // GeoNames writes some airports as "Rochester, Rochester International Airport".
    id: +c[0], kind: "town", level: 0, code: "POST", name: /^AIR/.test(c[7]) ? c[1].replace(/^[^,]+, /, "") : c[1], names: [], others: list(c[3], ",").filter((n) => n !== c[1] && (!/^AIR/.test(c[7]) || /air|field|base/i.test(n)) && /^[\p{Script=Latin}\p{P}\p{M}\s\d]+$/u.test(n)).slice(0, 6),
    lat: +c[4], lng: +c[5], codes: c.slice(10, 14),
    // The word "airport" says nothing by itself, so without this "Homer Airport" would be the largest Homer.
    population: /^AIR/.test(c[7]) ? 3e6 : 0,
  }))
}

type Spot = { id: number; lat: number; lng: number; people: number; region: string }
const near = (spots: Spot[] | undefined, p: { lat: number; lng: number }, within: number) => (spots ?? []).filter((q) => km(p, q) < within)
/** The records of a country by name, those that `pick` wants. */
function byName(country: string, pick: (c: string[]) => boolean, names = (c: string[]) => [c[1]]) {
  const at = new Map<string, Spot[]>()
  for (const c of rows(country)) {
    if (!pick(c)) continue
    const p = { id: +c[0], lat: +c[4], lng: +c[5], people: +c[14], region: c[10] }
    for (const key of new Set(names(c).map(joined))) at.get(key)?.push(p) ?? at.set(key, [p])
  }
  return at
}
function postOffices(country: string) {
  const at = new Map<string, Spot[]>()
  for (const c of readFileSync(new URL(`postcodes-${country}.tsv`, DATA), "utf8").split("\n").map((l) => l.split("\t"))) {
    if (!c[2]) continue
    const p = { id: 0, lat: +c[9], lng: +c[10], people: +c[11], region: c[4] } // here the number is how exact the point is, 6 at best
    at.get(joined(c[2]))?.push(p) ?? at.set(joined(c[2]), [p])
  }
  return at
}
const once = <T>(make: (country: string) => T) => { const made = new Map<string, T>(); return (country: string) => made.get(country) ?? made.set(country, make(country)).get(country)! }
const isSettled = (c: string[]) => (c[6] === "P" && !/^PPL(?:Q|W|H|CH)$/.test(c[7])) || (c[7] === "ISL" && isKnown(c))
const settled = once((c) => byName(c, isSettled))
const called = once((c) => byName(c, isSettled, (r) => [r[1], ...list(r[3], ",")]))
const governed = once((c) => byName(c, (r) => /^ADM[1-4]$/.test(r[7])))
const posted = once(postOffices)

/** GeoNames' "other divisions": school wards and precincts, provinces of long ago, and most of the rest twice. */
const isSpare = (country: string, p: Source) => p.code === "ADMD" && (/\b(?:ward|precinct|district|beat|historical)\b/i.test(p.name) || [settled, governed].some((of) => near(of(country).get(joined(p.name)), p, country === "US" ? 15 : 150).length > 0))

function american(place: Source) {
  if (place.kind === "area" && place.level === 2) place.names = place.names.filter((n) => /county|parish|borough|area|municipality/i.test(n)) // or "Orange" would be the county
  // Most of the other names of a large town are its name in other alphabets' spelling.
  if (place.level !== 1 && place.others.length > 8) place.others = place.others.filter((n) => /^(?:City|Ciudad|San|Santa|Los|Las|Nueva|Nuevo) /.test(n)).slice(0, 4)
  const small = place.kind === "town" && place.id && !place.population && !/^PPL[AC]/.test(place.code)
  const same = settled("US").get(joined(place.name))
  // The USA has a third more settlements than fit. Of several records with one name within 10 km, one gives the same answer.
  if ((place.level > 2 || small) && near(same, place, 10).some((q) => q.id !== place.id && (place.kind === "area" || q.people > 0 || q.id < place.id))) return false
  // Wisconsin has a city of Marion and two towns, as it calls its townships, of that name. Those are meant only by "Town of Marion".
  if (place.level > 2) {
    const [, kind, name] = place.name.match(/^(?:Charter )?(Town|Township|Village|City|Borough|Plantation|District) of (.+)$/) ?? []
    const known = same?.some((q) => q.region === place.codes[0] && q.people > 0)
    if (name) place.name = known || kind === "Township" ? `${name} ${kind}` : name
  }
  if (!small) return
  // GeoNames has no population for these. One with a post office of its name nearby has some hundreds.
  if (near(posted("US").get(joined(place.name)), place, 20).length) return void (place.population = 300)
  // The rest by what they cost: a name that's in the pack already is free, and a short one is cheap. Trailer parks and sections of a town come last.
  const last = place.code === "PPLX" || /mobile home|trailer|subdivision|\(historical\)/i.test(place.name)
  place.id += 1e8 * ((last ? 50 : 0) + ((same?.length ?? 0) > 1 ? 0 : place.name.length))
  if (last) place.others = []
}

export const rules: RulesByCountry = Object.fromEntries(Object.entries(WORDS).map(([country, words]) => {
  const [areas, towns, nation] = [byPlace(words.areas), byPlace(words.also), list(words.country, /\s*;\s*/)]
  function change(place: Source) {
    const [first] = place.codes
    if (isSpare(country, place)) return false
    // How many languages have a name for it tells how well known a town is: Hollywood in California has 57, the larger one in Florida 25.
    if (country === "US" && place.kind === "town" && place.id && !/^AIR/.test(place.code) && place.population < 300_000 && place.others.length > 5)
      place.population = Math.round((place.population || 300) * Math.min(3, Math.max(1, place.others.length / 20)))
    // GeoNames calls Bath "bʼt", Milton Keynes "MK" and the country "UB" and "KY" in some language or other. "UB1" is Southall's postcode.
    if (country === "GB") place.others = place.others.filter((n) => joined(n).replace(/\p{Lm}/gu, "").length > 2)
    if (place.kind === "country") place.names.push(...nation)
    if (place.kind === "area" && country !== "US") {
      const name = plain(place.name).replace(/\/.*$/, "")
      if (name !== place.name) [place.name, place.others] = [name, [place.name, ...place.others]]
    }
    if (place.kind === "area" && place.level === 1) place.names.push(...list(words.regions[first] ?? ""))
    if (place.kind === "area" && place.level === 2) place.names.push(...(areas.get(place.name) ?? areas.get(`${place.name},${first}`) ?? []))
    // A hamlet can have the same name as the city that is meant.
    if (place.kind === "town" && place.population >= 1000) {
      place.names.push(...(towns.get(place.name) ?? []), ...(towns.get(`${place.name},${first}`) ?? []))
      if (country === "US" && place.name === "New York City") [place.name, place.names] = ["New York", ["New York City", ...place.names]]
    }
    // "Columbia", "Sudbury" and "Durham" are towns first and the township, district and county of that name second. The reader prefers areas, so only the largest keep up.
    // Counties in the USA are always called so.
    if (place.level > (country === "US" ? 2 : 1)) place.population /= 30
    // Canada's rural postcodes are as large as a county, and the other files have some places far off. If GeoNames has the settlement, it knows better.
    if (place.code === "POST" && !place.id) {
      const same = called(country).get(joined(place.name)) ?? []
      if (country === "CA" && same.some((q) => q.region === first)) return false
      if (country === "NZ" && near(same, place, 5).length) return false
      if (/AU|US/.test(country) && same.some((q) => q.region === first) && near(posted(country).get(joined(place.name)), place, 5).every((q) => q.people < 4)) return false
    }
    // An old name or a nickname that's the real name of another place would take its searches.
    // GeoNames also calls Yorkshire "York", so this holds for regions of any size, and there the town may be nearer and much smaller.
    const isRegion = /^(RGN|ADMD)/.test(place.code)
    if (place.population > 0 && (place.population < 100_000 || isRegion))
      place.others = place.others.filter((n) => `${place.name} `.startsWith(`${n} `) || ![settled, governed].some((of) => of(country).get(joined(n))?.some((q) => q.people > (isRegion ? 1000 : place.population / 100) && km(place, q) > (isRegion ? 5 : 30))))
    // Half of New Zealand's towns have no population in GeoNames either.
    if (country === "NZ" && place.kind === "town" && place.id && !place.population && near(posted(country).get(joined(place.name)), place, 20).length) place.population = 300
    if (country === "US") return american(place)
  }
  return [country, { both: BOTH, search: words.search, generic: list(words.generic), streets: STREETS, noise: NOISE, change, extra: () => landOf(country) }]
}))
