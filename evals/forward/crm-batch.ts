// node evals/forward/crm-batch.ts /path/to/build
// Synthetic exports with independent city centres and IANA zones. No model output or benchmark fixtures.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import type { Geocoder, QueryInput, StructuredQuery } from "../../packages/core/src/types.d.ts"
import { distanceKm } from "../places.ts"

const countries = {
  US: ["USA", "United States", "U.S.A.", "United States of America", "U.S."],
  GB: ["GBR", "United Kingdom", "UK", "U.K."], CA: ["CAN", "Canada"],
  DE: ["DEU", "Deutschland", "Germany"], FR: ["FRA", "France"], AU: ["AUS", "Australia"],
  JP: ["JPN", "Japan", "日本"], BR: ["BRA", "Brasil", "Brazil"], IN: ["IND", "India"],
  MX: ["MEX", "México", "Mexico"], ES: ["ESP", "España", "Spain"], IT: ["ITA", "Italia", "Italy"],
  NL: ["NLD", "Nederland", "Holland", "Netherlands"], SG: ["SGP", "Singapore"],
}
type Country = keyof typeof countries
type Account = { country: Country; city: string; lat: number; lng: number; timezone: string; regions: string[]; zip: string; locations: string[] }
function market(country: Country, city: string, lat: number, lng: number, timezone: string, region = "", zip = "", ...locations: string[]): Account {
  return { country, city, lat, lng, timezone, regions: region.split("|"), zip, locations }
}
const markets = [
  market("US", "San Francisco", 37.78, -122.41, "America/Los_Angeles", "CA|California", "94105", "SF, CA", "San Francisco, CA, USA"),
  market("US", "New York", 40.75, -73.99, "America/New_York", "NY|New York", "10001", "NYC", "NYC, NY"),
  market("GB", "London", 51.51, -0.13, "Europe/London", "England", "", "London, UK", "LDN, UK"),
  market("US", "Los Angeles", 34.05, -118.25, "America/Los_Angeles", "CA|California", "90012", "LA, CA"),
  market("CA", "Toronto", 43.65, -79.38, "America/Toronto", "ON|Ontario", "", "Toronto, ON M5V 3L9"),
  market("US", "Austin", 30.27, -97.74, "America/Chicago", "TX|Texas", "78701", "Austin, TX 78701-3214", "ATX, TX"),
  market("DE", "Munich", 48.14, 11.58, "Europe/Berlin", "Bayern|Bavaria", "80331", "München, Deutschland"),
  market("FR", "Paris", 48.86, 2.35, "Europe/Paris", "Île-de-France", "75008", "Paris, France"),
  market("US", "Boston", 42.36, -71.06, "America/New_York", "MA|Massachusetts", "02110", "Boston, MA 02110-1301"),
  market("AU", "Sydney", -33.87, 151.21, "Australia/Sydney", "NSW|New South Wales", "", "Sydney, NSW"),
  market("JP", "Tokyo", 35.68, 139.69, "Asia/Tokyo", "Tokyo", "", "Tokyo, Japan"),
  market("BR", "São Paulo", -23.55, -46.63, "America/Sao_Paulo", "SP|São Paulo", "", "Sao Paulo, Brasil"),
  market("IN", "Mumbai", 19.08, 72.88, "Asia/Kolkata", "Maharashtra", "", "Mumbai, India"),
  market("MX", "Mexico City", 19.43, -99.13, "America/Mexico_City", "CDMX|Mexico City", "", "CDMX"),
  market("DE", "Berlin", 52.52, 13.4, "Europe/Berlin", "Berlin", "10115", "Berlin, Germany"),
  market("ES", "Madrid", 40.42, -3.7, "Europe/Madrid", "Madrid", "", "Madrid, España"),
  market("IT", "Milan", 45.46, 9.19, "Europe/Rome", "Lombardia", "", "Milan, Italy"),
  market("NL", "Amsterdam", 52.37, 4.9, "Europe/Amsterdam", "Noord-Holland", "", "Amsterdam, Netherlands"),
  market("SG", "Singapore", 1.29, 103.85, "Asia/Singapore", "", "", "Singapore"),
  market("US", "Seattle", 47.61, -122.33, "America/Los_Angeles", "WA|Washington", "98101", "Seattle, WA"),
  market("US", "Chicago", 41.88, -87.63, "America/Chicago", "IL|Illinois", "60601", "Chicago, Illinois"),
  market("US", "Washington", 38.9, -77.04, "America/New_York", "DC|District of Columbia", "20001", "Washington, D.C.", "DC", "Washington DC"),
  market("US", "Atlanta", 33.75, -84.39, "America/New_York", "GA|Georgia", "30303", "ATL, GA"),
  market("CA", "Vancouver", 49.28, -123.12, "America/Vancouver", "BC|British Columbia", "", "Vancouver, BC"),
  market("US", "Houston", 29.76, -95.37, "America/Chicago", "Texas|TX", "77002", "HTX, TX"),
  market("US", "Philadelphia", 39.95, -75.17, "America/New_York", "PA|Pennsylvania", "19103", "Philly, PA"),
  market("US", "New Orleans", 29.95, -90.07, "America/Chicago", "LA|Louisiana", "70112", "NOLA, LA"),
  market("US", "Las Vegas", 36.17, -115.14, "America/Los_Angeles", "NV|Nevada", "89101", "Vegas, NV"),
  market("AU", "Melbourne", -37.81, 144.96, "Australia/Melbourne", "VIC|Victoria", "", "Melbourne, Australia"),
  market("GB", "Manchester", 53.48, -2.24, "Europe/London", "England", "", "Manchester, UK"),
  market("ES", "Barcelona", 41.39, 2.17, "Europe/Madrid", "Catalonia", "", "Barcelona, Spain"),
  market("CA", "Montréal", 45.5, -73.57, "America/Toronto", "QC|Québec", "", "Montreal, Canada"),
  market("BR", "Rio de Janeiro", -22.91, -43.17, "America/Sao_Paulo", "RJ|Rio de Janeiro", "", "Rio de Janeiro, Brazil"),
  market("IN", "Bengaluru", 12.97, 77.59, "Asia/Kolkata", "Karnataka", "", "Bangalore, India"),
  market("JP", "Osaka", 34.69, 135.5, "Asia/Tokyo", "Osaka", "", "Osaka, Japan"),
  market("MX", "Monterrey", 25.69, -100.32, "America/Monterrey", "Nuevo León", "", "Monterrey, México"),
  market("FR", "Lyon", 45.76, 4.84, "Europe/Paris", "Auvergne-Rhône-Alpes", "69002", "Lyon, France"),
  market("IT", "Rome", 41.9, 12.5, "Europe/Rome", "Lazio", "", "Roma, Italia"),
  market("NL", "Rotterdam", 51.92, 4.48, "Europe/Amsterdam", "Zuid-Holland", "", "Rotterdam, Netherlands"),
  market("US", "Portland", 45.52, -122.68, "America/Los_Angeles", "OR|Oregon", "97205", "Portland, OR"),
  market("US", "Portland", 43.66, -70.25, "America/New_York", "ME|Maine", "04101", "Portland, ME"),
]

let seed = 0xdec28
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
  return seed / 2 ** 32
}
const pick = <T>(values: T[]) => values[Math.floor(random() * values.length)]
const noise = (s: string) => pick([s, s.toUpperCase(), " " + s.toLowerCase() + "  ", s.replaceAll(" ", "  ")])
let mass = 0
const cumulative = markets.map((_, i) => mass += 1 / (i + 1))
type Row = { query: QueryInput; expected?: Account; group: "structured" | "location" | "junk" | "conflict" }
const rows: Row[] = []
for (let i = 0; i < 4250; i++) {
  const rank = random() * mass
  const expected = markets[cumulative.findIndex(x => x > rank)]
  const { country, city, regions, zip, locations } = expected
  if (random() < 0.35) {
    rows.push({ query: noise(pick(locations)), expected, group: "location" })
    continue
  }
  let postcode = random() < 0.75 ? zip : ""
  if (country === "US" && postcode && random() < 0.75) postcode += "-" + String(Math.floor(random() * 10000)).padStart(4, "0")
  const query = { city: noise(city), region: noise(pick(regions)), postcode, country: noise(pick([country, ...countries[country]])) }
  rows.push({ query, expected, group: "structured" })
}
const junk = ["Remote", "Fully Remote", "N/A", "TBD", "Unknown", "Worldwide", "WFH", "--", "Global", "Hybrid", "NA", "Online", "Work from home", "Virtual", "None"]
for (let i = 0; i < 500; i++) {
  const city = noise(pick(junk))
  rows.push({ query: i % 2 ? city : { city, country: pick(["USA", "CA", "GBR", "France"]) }, group: "junk" })
}
const conflicts: StructuredQuery[] = [
  { city: "Miami", region: "New York", postcode: "10001", country: "US" },
  { city: "San Francisco", region: "CA", postcode: "90001", country: "USA" },
  { city: "Boston", region: "MA", postcode: "94105-1234", country: "United States" },
  { city: "Toronto", region: "BC", country: "CAN" },
  { city: "Munich", region: "Berlin", country: "Deutschland" },
  { city: "Paris", postcode: "69002", country: "FRA" },
  { city: "Seattle", region: "TX", country: "US" },
  { city: "Sydney", region: "VIC", country: "AUS" },
  { city: "New York", region: "NY", postcode: "02110", country: "USA" },
]
// Also simulate a stale billing ZIP after a move. Keep the city and state together,
// including when two states have a Portland.
const domestic = markets.filter(m => m.country === "US" && m.zip)
for (let i = 0; i < 250; i++) {
  if (i % 2 === 0) {
    rows.push({ query: pick(conflicts), group: "conflict" })
    continue
  }
  const account = pick(domestic)
  const old = pick(domestic.filter(m => m !== account))
  const query = {
    city: noise(account.city), region: noise(pick(account.regions)), country: noise(pick(["US", ...countries.US])),
    postcode: old.zip + (random() < 0.5 ? "-1234" : ""),
  }
  rows.push({ query, group: "conflict" })
}
for (let i = rows.length - 1; i > 0; i--) {
  const j = Math.floor(random() * (i + 1))
  ;[rows[i], rows[j]] = [rows[j], rows[i]]
}

type Hit = { lat: number; lng: number; country: string; timezone: string | null } | null
function score(label: string, hits: Hit[], ms: number) {
  assert.equal(hits.length, rows.length)
  let correct = 0, junk = 0, conflicts = 0
  const failures = new Map<string, number>()
  rows.forEach(({ group, expected: e, query }, i) => {
    const hit = hits[i]
    if (e) {
      if (hit && hit.country === e.country && hit.timezone === e.timezone && distanceKm(hit.lat, hit.lng, e.lat, e.lng) <= 25) {
        correct++
        return
      }
    } else if (!hit) return
    else if (group === "junk") junk++
    else conflicts++
    const key = group + " " + (e?.city ?? JSON.stringify(query))
    failures.set(key, (failures.get(key) ?? 0) + 1)
  })
  const rate = rows.length * 1000 / ms
  const stat = (n: number, total: number) => `${n}/${total} (${(n * 100 / total).toFixed(2)}%)`
  console.log(`${label}: valid ${stat(correct, 4250)}, junk FP ${stat(junk, 500)}, conflict FP ${stat(conflicts, 250)}, combined FP ${stat(junk + conflicts, 750)}, ${Math.round(rate)} rows/s (${ms.toFixed(1)} ms)`)
  if (failures.size) console.log("Misses by group:", Object.fromEntries([...failures].sort((a, b) => b[1] - a[1])))
  if (correct < 4080 || junk > 10 || conflicts > 5 || rate < 5000) process.exitCode = 1
}

const dist = resolve(process.argv[2] ?? "dist")
const sdk: Geocoder = await import(pathToFileURL(resolve(dist, "index.js")).href)
const queries = rows.map(row => row.query)
console.log(`${rows.length} rows, ${new Set(queries.map(q => JSON.stringify(q))).size} distinct raw inputs, ${new Set(rows.map(r => r.expected?.country).filter(Boolean)).size} countries`)
const start = performance.now()
const hits = await sdk.geocodeBatch(queries)
score("SDK", hits, performance.now() - start)

// Mix contacts with only a free-form location into the same four-column address export.
const input = "id,city,state,postal_code,country,location\n" + rows.map(({ query }, i) => {
  const fields = typeof query === "string" ? ["", "", "", "", query] : [query.city, query.region, query.postcode, query.country, ""]
  return i + "," + fields.map(value => '"' + (value ?? "").replaceAll('"', '""') + '"').join(",")
}).join("\n")
const launched = performance.now()
const cli = spawnSync(process.execPath, [resolve(dist, "cli.js"), "batch", "--format=csv"], { input, encoding: "utf8", maxBuffer: 8 << 20 })
const elapsed = performance.now() - launched
if (cli.error) throw cli.error
assert.equal(cli.status, 0, cli.stderr)
const [header, ...lines] = cli.stdout.trimEnd().split(/\r?\n/)
assert.ok(header.endsWith(",geocodelm_timezone,geocodelm_match"))
// The last seven output fields contain no CSV metacharacters. Earlier fields may contain quoted commas.
score("CLI (including process startup)", lines.map((line, i) => {
  assert.ok(line.startsWith(i + ","), "missing or reordered contact " + i)
  const [country, , lat, lng, , timezone, match] = line.split(",").slice(-7)
  if (!country) {
    assert.equal(match, "")
    return null
  }
  assert.match(match, /^(exact|fuzzy|inferred)$/)
  return { country, lat: Number(lat), lng: Number(lng), timezone }
}), elapsed)
