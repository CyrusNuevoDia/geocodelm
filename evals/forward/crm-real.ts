// node evals/forward/crm-real.ts [dist-dir] [--held | --misses]
import assert from "node:assert/strict"
import { createReadStream, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { Place, QueryInput, StructuredQuery } from "../../packages/core/src/types.d.ts"
import { distanceKm } from "../places.ts"

const args = process.argv.slice(2)
const held = args.includes("--held"), misses = args.includes("--misses")
const paths = args.filter(a => !a.startsWith("-"))
if ((held && misses) || paths.length > 1 || args.length !== paths.length + Number(held) + Number(misses)) {
  console.error("Usage: node evals/forward/crm-real.ts [dist-dir] [--held | --misses]")
  process.exit(2)
}

type Point = { country: string; lat: number; lng: number }
type Address = Point & { query: string; kind: string; source: string; doubt: string | null }
type Company = { country: string; city: string; postalCode: string | null; addressLines: string[] | null }
type Town = Point & { name: string; admin: string; timezone: string }
type Contact = Point & { city: string; street?: string; postcode?: string; region?: string; town: Town; registry: boolean }
type Group = "structured-clean" | "structured-dirty" | "freetext-dirty" | "swapped-columns" | "conflict-negatives" | "junk-negatives"
type Row = { group: Group; query: QueryInput; expected?: Contact; country?: string; typo?: boolean }

function lines(path: string) {
  return readFileSync(new URL("../../datasets/" + path, import.meta.url), "utf8").trimEnd().split("\n")
}
function registry<T>(file: string): T[] {
  return lines("world/" + file + ".jsonl").map(line => JSON.parse(line))
}
function hash(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}
const clean = (s = "") => s.replace(/\s+/g, " ").replace(/^[ ,.]+|[ ,.]+$/g, "")
const strip = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "")
const fold = (s: string) => strip(s.toLowerCase()).replaceAll("ß", "ss").replace(/[ıłøđ]/g, c =>
  "ilod"["ıłøđ".indexOf(c)]).replace(/[^\p{L}\p{N}]/gu, "")
const key = (country: string, city: string) => country + ":" + fold(city)
const point = (p: Point) => p.country + ":" + p.lat + "," + p.lng
const distance = (a: Point, b: Point) => distanceKm(a.lat, a.lng, b.lat, b.lng)
const postalKey = (s: string) => s.toUpperCase().replace(/[\s-]/g, "")
const countries = new Map<string, { names: string[]; postal?: RegExp }>()
for (const line of lines("geonames/countryInfo.txt")) {
  if (line.startsWith("#")) continue
  const f = line.split("\t"), country = f[0]
  const names = [country, f[1], f[4]]
  const language = f[15]?.split(",")[0]
  if (language && /^[a-z]{2,3}(-[A-Z]{2})?$/.test(language)) {
    const local = new Intl.DisplayNames([language], { type: "region" }).of(country)
    if (local && !names.includes(local)) names.push(local)
  }
  countries.set(country, { names, postal: f[14]?.trim() ? new RegExp("^(?:" + f[14].trim() + ")$", "i") : undefined })
}
const admins = new Map(lines("geonames/admin1CodesASCII.txt").map(line => {
  const [code, name] = line.split("\t")
  return [code, name]
}))

// Recover company fields by reversing the three renderings in evals/world/addresses.py.
// Streets can contain commas and postal codes can contain spaces.
const companies = registry<Company>("companies")
const rendered = new Map<string, Company>()
const businesses = new Map<string, string>()
const wanted = new Set<string>()
for (const c of companies) {
  c.city = clean(c.city)
  wanted.add(key(c.country, c.city))
  const parts = (c.addressLines ?? []).map(clean).filter(Boolean)
  for (const line of parts) {
    const name = /^c\/o\s+([^\d]{4,70}\b(?:ltd|limited|llc|inc|gmbh|corp|ag|sa|plc))$/i.exec(line)?.[1]
    if (name) businesses.set(name, c.country)
  }
  if (!parts.length || parts.some(p => /c\/o|p\.? ?o\.? box/i.test(p))) continue
  const town = [clean(c.postalCode ?? ""), c.city].filter(Boolean).join(" ")
  for (const text of [parts[0] + ", " + c.city, parts[0] + ", " + town, [...parts, town].join(", ")]) {
    rendered.set(c.country + ":" + text, c)
  }
}

const sources = ["tuning", "held"].map(split => registry<Address>("addresses-" + split))
const owners = new Map<string, number>()
function reserve(k: string, bit: number) {
  owners.set(k, (owners.get(k) ?? 0) | bit)
}
const parsed = new Map<Address, { city: string; company?: Company }>()
for (const [i, source] of sources.entries()) {
  for (const a of source) {
    const { country, kind, query } = a
    reserve(point(a), 1 << i)
    const text = kind.endsWith("country") || kind === "whole address" || kind === "full address line"
      ? query.slice(0, query.lastIndexOf(", ")) : query
    const company = rendered.get(country + ":" + text)
    const city = a.source === "company" ? company?.city :
      kind === "full address line" ? undefined : kind.startsWith("city") ? text.split(", ")[0] : text.split(", ").at(-1)
    // Reserve even doubtful and unparseable rows. A postcode may precede a multiword city.
    const tail = text.split(", ").at(-1)!
    const candidates = city ? [city] : tail.split(" ").map((_, j, words) => words.slice(j).join(" "))
    for (const name of candidates) {
      wanted.add(key(country, name))
      reserve(key(country, name), 1 << i)
    }
    if (city && !a.doubt) parsed.set(a, { city, company: a.source === "company" ? company : undefined })
  }
}

// Keep aliases only for names the registries actually use. Latitude buckets bound
// the search without a longitude approximation at the poles or the date line.
const named = new Map<string, Town[]>(), bands = new Map<string, Town[]>()
function index(map: Map<string, Town[]>, k: string, t: Town) {
  const list = map.get(k)
  if (list) list.push(t)
  else map.set(k, [t])
}
for (const line of lines("geonames/cities500.txt")) {
  const f = line.split("\t"), country = f[8]
  const t = { country, name: f[1], lat: +f[4], lng: +f[5], admin: f[10], timezone: f[17] }
  index(bands, country + Math.floor(t.lat), t)
  for (const k of new Set([f[1], f[2], ...f[3].split(",")].filter(Boolean).map(n => key(country, n)))) {
    if (wanted.has(k)) index(named, k, t)
  }
}
function nearest(p: Point) {
  let best: Town | undefined, min = 25
  const zones = new Set<string>()
  for (let b = Math.floor(p.lat - .23); b <= Math.floor(p.lat + .23); b++) {
    for (const t of bands.get(p.country + b) ?? []) {
      const d = distance(t, p)
      if (d <= 15) zones.add(t.timezone)
      if (d <= min) { best = t; min = d }
    }
  }
  return best?.timezone.includes("/") && zones.size === 1 && zones.has(best.timezone) ? best : undefined
}

// The upstream split is point-based and alternates rows in small countries.
// Quarantine shared names, shared points and aliases of the same GeoNames town.
for (const [k, towns] of named) {
  const mask = owners.get(k)
  if (mask) for (const t of towns) reserve(point(t), mask)
}
const pools: Contact[][] = [[], []]
const postcodes = new Map<string, Set<string>>()
function add(p: Point, city: string, town: Town, i: number, company?: Company) {
  const country = p.country, info = countries.get(country)
  if (!info || !town.timezone || !fold(city) || /[,;\d]/.test(city)) return
  const code = clean(company?.postalCode ?? "").toUpperCase()
  const postcode = info.postal?.test(code) && !/^0+$/.test(postalKey(code)) ? code : undefined
  const region = admins.get(country + "." + town.admin)
  const street = clean(company?.addressLines?.[0])
  pools[i].push({ country, lat: p.lat, lng: p.lng, city, town, street, region, postcode, registry: p !== town })
}
for (const [a, { city, company }] of parsed) {
  const k = key(a.country, city), mask = owners.get(k)!
  if (mask === 3 || owners.get(point(a)) !== mask) continue
  const town = nearest(a)
  if (!town || !named.get(k)?.includes(town) || ((owners.get(point(town)) ?? 0) | mask) !== mask) continue
  add(a, city, town, mask - 1, company)
}
// Supplement only with unique city matches outside both address files. Hash the
// canonical name so localized spellings travel together.
for (const c of companies) {
  const k = key(c.country, c.city), towns = named.get(k)
  if (c.postalCode) {
    const code = c.country + ":" + postalKey(c.postalCode)
    if (!postcodes.has(code)) postcodes.set(code, new Set())
    postcodes.get(code)!.add(k)
  }
  if (owners.has(k) || towns?.length !== 1 || !c.addressLines?.length ||
      c.addressLines.some(s => /c\/o|p\.? ?o\.? box/i.test(s))) continue
  const t = towns[0], canonical = key(t.country, t.name)
  if (owners.has(point(t)) || owners.has(canonical) || nearest(t) !== t) continue
  add(t, c.city, t, hash(canonical) % 2, c)
}
const keys = pools.map(pool => new Set(pool.flatMap(c => [key(c.country, c.city), key(c.country, c.town.name), point(c.town)])))
const shared = keys[0].intersection(keys[1])
for (const [i, pool] of pools.entries()) {
  pools[i] = pool.filter(c => ![key(c.country, c.city), key(c.country, c.town.name), point(c.town)].some(k =>
    shared.has(k) || ((owners.get(k) ?? 0) & (2 - i))))
}
// Release the large lookup tables before the SDK opens its country packs.
bands.clear()
rendered.clear()
companies.length = 0
wanted.clear()
parsed.clear()
const splitKeys = pools.map(pool => new Set(pool.map(c => key(c.country, c.city))))
assert.equal(splitKeys[0].intersection(splitKeys[1]).size, 0)
for (const [i, set] of splitKeys.entries()) for (const k of set) assert.equal((owners.get(k) ?? 0) & (2 - i), 0)

// cities500 omits small namesakes. Veto conflicts against the full populated-place
// file, including aliases, without holding five million settlements in memory.
const regions = new Map<string, Set<string>>()
const conflictNames = new Set<string>()
for (const c of pools.flat()) {
  for (const name of [c.city, strip(c.city)]) {
    conflictNames.add(name.toLowerCase())
  }
}
const file = createReadStream(new URL("../../datasets/geonames-all/populated.tsv", import.meta.url),
  { encoding: "utf8", highWaterMark: 1 << 20 })
let tail = ""
for await (const chunk of file) {
  const records = (tail + chunk).split("\n")
  tail = records.pop()!
  for (const line of records) {
    // Only parse the admin columns on a match. GeoNames supplies both
    // the local spelling and an ASCII transliteration before the alias list.
    const first = line.indexOf("\t") + 1, second = line.indexOf("\t", first) + 1
    const third = line.indexOf("\t", second) + 1, end = line.indexOf("\t", third)
    const variants = end === third ? [] : line.slice(third, end).split(",")
    const name = line.slice(first, second - 1), ascii = line.slice(second, third - 1)
    variants.push(name)
    if (name !== ascii) variants.push(ascii)
    for (const variant of variants) {
      if (!conflictNames.has(variant.toLowerCase())) continue
      const f = line.split("\t", 11)
      if (["PPLH", "PPLQ", "PPLW"].includes(f[7])) continue
      const k = key(f[8], variant)
      if (!regions.has(k)) regions.set(k, new Set())
      regions.get(k)!.add(f[10])
    }
  }
}
assert.equal(tail, "")

const scripts = ("Latin Cyrillic Greek Arabic Hebrew Armenian Georgian Han Hangul Hiragana Katakana Thai Lao Khmer Myanmar " +
  "Devanagari Bengali Gujarati Gurmukhi Tamil Telugu Kannada Malayalam Sinhala Ethiopic Tibetan Mongolian Syriac Thaana Oriya").split(" ")
  .map(name => ({ name, pattern: new RegExp("\\p{Script=" + name + "}", "u") }))
const nonLatin = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u
const textOf = (q: QueryInput) => typeof q === "string" ? q : Object.values(q).join(" ")
const cityKey = (c: Contact) => key(c.country, c.city)
const full = (c: Contact) => countries.get(c.country)!.names[2]
const label = (c: Contact, i: number) => countries.get(c.country)!.names[i % 4] ?? full(c)

// Take one town per country before a second, preferring original address rows
// and complete postal data within each country.
function spread(pool: Contact[], salt: string) {
  const ranked = pool.map(c => ({ c, rank: hash(salt + cityKey(c) + c.street) / 2 ** 32 -
    Number(!!c.postcode) - Number(c.registry) - Number(nonLatin.test(c.city + c.street)) }))
  ranked.sort((a, b) => a.rank - b.rank)
  const seen = new Set<string>(), counts = new Map<string, number>()
  const order = []
  for (const { c } of ranked) {
    if (seen.has(cityKey(c))) continue
    seen.add(cityKey(c))
    const n = counts.get(c.country) ?? 0
    counts.set(c.country, n + 1)
    order.push({ c, n })
  }
  return order.sort((a, b) => a.n - b.n).map(x => x.c)
}

function dataset(i: number) {
  const pool = pools[i], rows: Row[] = []
  const contacts = spread(pool, "structured").slice(0, 500)
  const noise = ["Suite 410", "Floor 2", "Attn: Billing", "C/O Finance", "Bldg B"]
  for (const [j, c] of contacts.entries()) {
    const { city, region, postcode } = c
    const query = { city, region, postcode, country: label(c, j) }
    rows.push({ group: "structured-clean", expected: c, query })
    const dirty: StructuredQuery = { ...query }
    if (j % 3 === 0) delete dirty.country
    if (postcode && c.country === "US" && /^\d{5}$/.test(postcode)) dirty.postcode += "-4102"
    else if (postcode && j % 2) {
      const mid = Math.floor(postcode.length / 2)
      dirty.postcode = postcode.slice(0, mid) + "  " + postcode.slice(mid)
    }
    const token = noise[j % noise.length]
    dirty.street = (j % 2 ? [token, c.street] : [c.street, token]).filter(Boolean).join(", ")
    const shortened = key(c.country, city.slice(0, 3) + city.slice(4))
    const typo = j % 4 === 0 && /^[a-zA-Z]{6,}$/.test(city) && !owners.has(shortened) && !splitKeys[1 - i].has(shortened)
    dirty.city = typo ? city.slice(0, 3) + city.slice(4) : j % 3 === 1 ? city.toUpperCase() :
      j % 3 === 2 ? city.toLowerCase() : /\p{Script=Latin}/u.test(city) ? strip(city) : city
    rows.push({ group: "structured-dirty", expected: c, query: dirty, typo })
  }
  for (const [j, c] of spread(pool, "free").slice(0, 500).entries()) {
    const { city, region, street, postcode } = c
    const query = nonLatin.test(street ?? "") ? [street, postcode, city, full(c)].filter(Boolean).join(", ") :
      j % 4 === 1 && street && postcode ? `Attn: Ops, ${street}, ${city} ${postcode}` :
      j % 4 === 2 ? `${city} (${label(c, j + 1)})` :
      j % 4 === 3 && street ? `${street} - ${city} - ${full(c)}` :
      [city, region, label(c, Math.floor(j / 4))].filter(Boolean).join(", ")
    rows.push({ group: "freetext-dirty", expected: c, query })
  }
  for (const [j, c] of spread(pool, "swap").slice(0, 250).entries()) {
    const { city, region, country, postcode } = c
    const query = j % 3 === 0 && region && fold(city) !== fold(region) &&
      !owners.has(key(country, region)) && !splitKeys[1 - i].has(key(country, region)) ? { city: region, region: city, country } :
      j % 3 !== 2 && postcode ? { city: city + " " + postcode, country: full(c) } : { city, region: country }
    rows.push({ group: "swapped-columns", expected: c, query })
  }

  const unique = pool.filter(c => named.get(cityKey(c))?.length === 1)
  const donors = spread(unique, "donors")
  const used = new Set<string>()
  for (const [kind, target] of [["region", 120], ["postcode", 115], ["country", 115]] as const) {
    let count = 0
    for (const c of spread(unique, kind)) {
      const { city, region, country } = c
      if (used.has(cityKey(c)) || !region || fold(region) === fold(city)) continue
      if (kind === "postcode" && regions.get(cityKey(c))?.size !== 1) continue
      let query: StructuredQuery
      if (kind === "country") {
        const wrong = donors[hash(cityKey(c)) % donors.length].country
        if (wrong === country || regions.has(key(wrong, city)) || owners.has(key(wrong, city)) ||
            splitKeys[1 - i].has(key(wrong, city))) continue
        query = { city, region, country: wrong }
      } else {
        const donor = donors.find(d => d.country === country && (kind === "region"
          ? d.region && !regions.get(cityKey(c))?.has(d.town.admin) && d.town.admin !== c.town.admin && d.region !== region && distance(c, d) > 250
          : d.postcode && c.postcode && postalKey(d.postcode) !== postalKey(c.postcode) &&
            postcodes.get(country + ":" + postalKey(d.postcode))?.size === 1 && distance(c, d) > 200))
        if (!donor) continue
        query = { city, country, [kind]: donor[kind] }
      }
      rows.push({ group: "conflict-negatives", country, query })
      used.add(cityKey(c))
      if (++count === target) break
    }
    assert.equal(count, target, kind + " conflicts")
  }
  // companies.py omits entity names. Use only care-of lines ending in a legal suffix.
  const names = [...businesses].filter(([name]) => hash(fold(name)) % 2 === i)
    .sort(([a], [b]) => hash("care:" + a) - hash("care:" + b)).slice(0, 100)
  for (const [j, [name, country]] of names.entries()) {
    rows.push({ group: "junk-negatives", country, query: j % 2 ? { city: name } : { street: name } })
  }
  const junk = ["Remote", "TBD", "N/A", "EMEA", "APAC", "Worldwide", "Billing Dept", "Work from home",
    "Hybrid", "Online", "Unknown", "Not provided", "Virtual", "WFH", "Global", "Unassigned"]
  for (let j = 0; j < 200; j++) {
    const city = junk[j % 8 + i * 8]
    const country = j === 0 ? "US" : j === 2 ? "GB" : contacts[j].country
    const query = j === 1 ? { city: i ? "Unknown" : "TBD" } :
      j % 13 === 5 ? { postcode: i ? "12345-678901" : "12345-67890", country } : { city, country }
    rows.push({ group: "junk-negatives", country: query.country, query })
  }
  assert.equal(rows.length, 2400)
  return rows
}

const splits = [dataset(0), dataset(1)]
const inputs = splits.map(split => new Set(split.map(r => JSON.stringify(r.query))))
assert.equal(inputs[0].intersection(inputs[1]).size, 0, "shared CRM inputs")
const rows = splits[Number(held)]
const queries = rows.map(r => r.query)
const sdk: typeof import("../../packages/core/src/types.d.ts") = await import(pathToFileURL(resolve(paths[0] ?? "dist", "index.js")).href)
const geocoder = sdk.createGeocoder()
const batchStart = performance.now()
const hits = await geocoder.geocodeBatch(queries)
const elapsed = performance.now() - batchStart
assert.equal(hits.length, rows.length)
for (const group of new Set(rows.map(r => r.group))) {
  const j = rows.findIndex(r => r.group === group)
  const single = await geocoder.geocode(queries[j])
  assert.ok(JSON.stringify(single) === JSON.stringify(hits[j]), "batch/single mismatch in " + group)
}

// Evaluate evidence only on returned places. A null has no matchCode and is
// already charged against recall. Rejected negatives likewise earn no free credit.
function contract(row: Row, hit: Place) {
  const code = hit.matchCode, q = row.query
  if (!code || ![0, 1, 2].includes(code.edits) ||
      ![code.locality, code.country, code.region, code.postcode].every(s =>
        ["exact", "fuzzy", "inferred", "not_applicable"].includes(s))) return false
  if (code.locality === "exact" && (code.edits || row.typo)) return false
  if (code.postcode === "exact" && !hit.postcode) return false
  if (typeof q === "string") return true
  if (!row.expected) return ![code.locality, code.region, code.postcode].includes("exact")
  if (q.country && (hit.country !== row.expected.country || code.country !== "exact")) return false
  if (q.region && (code.region !== "exact" || (!hit.region && hit.kind !== "area"))) return false
  if (q.postcode && (code.postcode !== "exact" ||
      postalKey(q.postcode.replace(/^(\d{5})-\d{4}$/, "$1")) !== postalKey(hit.postcode ?? ""))) return false
  if (q.city && code.locality === "not_applicable") return false
  if (row.group === "swapped-columns" && code.locality === "exact" && q.city !== row.expected.city) return false
  return true
}

const pct = (n: number, total: number) => total ? 100 * n / total : 0
function rate(n: number, total: number) {
  return total ? `${n}/${total} (${pct(n, total).toFixed(2)}%)` : "—"
}
function wilson(n: number, total: number) {
  if (!total) return "—"
  const z = 1.95996398454, p = n / total, denom = 1 + z * z / total
  const center = (p + z * z / (2 * total)) / denom
  const half = z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total) / denom
  return rate(n, total) + ` [${Math.max(0, 100 * (center - half)).toFixed(2)}, ${Math.min(100, 100 * (center + half)).toFixed(2)}]%`
}
console.log(held ? "held" : "tuning", "| eligible country/city keys (tuning, held):", splitKeys[0].size, splitKeys[1].size,
  "| shared: 0 | opposite address-file overlaps: 0 | shared raw queries: 0")
console.log("Group | Rows | Countries (source) | Scripts | Non-Latin rows | @25 km | @10 km | Timezone | matchCode | Locality exact/fuzzy/inferred/NA | Conflict FP [95% CI] | Junk FP [95% CI]")
function score(group?: Group) {
  let valid = 0, near = 0, close = 0, tz = 0, returned = 0, compliant = 0
  let conflicts = 0, conflictFP = 0, junk = 0, junkFP = 0, otherScript = 0
  const counts = { exact: 0, fuzzy: 0, inferred: 0, not_applicable: 0 }
  const origins = new Set<string>(), writing = new Set<string>()
  for (const [j, r] of rows.entries()) {
    if (group && group !== r.group) continue
    const e = r.expected, hit = hits[j], text = textOf(r.query)
    if (e?.country || r.country) origins.add((e?.country ?? r.country)!)
    if (nonLatin.test(text)) otherScript++
    for (const { name, pattern } of scripts) if (pattern.test(text)) writing.add(name)
    const ok = !hit || contract(r, hit)
    if (hit) {
      returned++
      if (ok) compliant++
      counts[hit.matchCode?.locality ?? "not_applicable"]++
    }
    const km = e && hit && e.country === hit.country ? distance(e, hit) : Infinity
    if (e) {
      valid++
      if (km <= 25) near++
      if (km <= 10) close++
      if (hit?.timezone === e.town.timezone) tz++
    } else if (r.group === "conflict-negatives") {
      conflicts++
      if (hit) conflictFP++
    } else {
      junk++
      if (hit) junkFP++
    }
    if (group && misses && (!ok || (e ? km > 25 || hit?.timezone !== e.town.timezone : hit))) {
      console.error(JSON.stringify({ group, query: r.query, expected: e && [e.country, e.city, e.town.timezone],
        result: hit && [hit.country, hit.name, hit.timezone, hit.matchCode] }))
    }
  }
  console.log([group ?? "overall", valid + conflicts + junk, origins.size, writing.size, otherScript,
    rate(near, valid), rate(close, valid), rate(tz, valid), rate(compliant, returned), Object.values(counts).join("/"),
    wilson(conflictFP, conflicts), wilson(junkFP, junk)].join(" | "))
  if (!group) {
    console.log("Scripts:", [...writing].sort().join(", "))
    console.log(`geocodeBatch: ${Math.round(rows.length * 1000 / elapsed)} rows/s in ${(elapsed / 1000).toFixed(3)}s | wall: ${(performance.now() / 1000).toFixed(3)}s`)
    const value = .5 * pct(near, valid) + .2 * pct(tz, valid) + .15 * (100 - pct(conflictFP, conflicts)) + .15 * (100 - pct(junkFP, junk))
    console.log("CRM Score:", value.toFixed(2))
  }
}
for (const group of new Set(rows.map(r => r.group))) score(group)
score()
