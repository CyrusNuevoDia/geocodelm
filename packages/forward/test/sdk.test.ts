// [DIST=/path/to/build] node packages/forward/test/sdk.test.ts — exercise the published entry point and check the unrounded calibration directly.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { setImmediate } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import { brotliDecompressSync } from "node:zlib"
import { calibrate } from "../src/ranking.ts"
import type { connect } from "../src/geocoder.ts"
import type { CandidateOptions, GeocoderConfig, SuggestOptions } from "../../core/src/types.d.ts"

const dist = process.env.DIST ?? resolve(import.meta.dirname, "../../../dist")
type Controller = Omit<ReturnType<typeof connect>, "open">
const sdk: Omit<Controller, "clearCache"> & { createGeocoder(config?: GeocoderConfig): Controller } = await import(pathToFileURL(resolve(dist, "index.js")).href)
const {
  candidates, createGeocoder, geocode, geocodeBatch, preload, reverseGeocode, reverseGeocodeBatch, suggest,
} = sdk

const eiffel = { lat: 48.8584, lng: 2.2945 }
const maine = { lat: 43.66, lng: -70.25 }
const acrossPacific = [170, -50, -170, 0] as const
const asset = (name: string) => readFile(resolve(dist, name))
const manifest = JSON.parse((await asset("manifest.json")).toString())
assert.ok(manifest.files.suggest.br <= 620_000)

// Simulate a CDN that has already decoded Content-Encoding. Use the real bytes for every engine.
function cdn(beforeRead?: (name: string) => Promise<Response | void>) {
  const paths: string[] = []
  const baseUrl = "https://assets.example.test/sdk"
  const config: GeocoderConfig = {
    baseUrl, transport: "http",
    async fetch(input) {
      const url = input instanceof Request ? input.url : String(input)
      assert.ok(url.startsWith(baseUrl + "/"), url)
      const path = url.slice(baseUrl.length + 1)
      paths.push(path)
      const override = await beforeRead?.(path)
      if (override) return override
      if (path.startsWith("wasm/")) return new Response(Uint8Array.from(await asset("files/" + path)))
      assert.match(path, /^[\w.-]+\.bin$/)
      return new Response(Uint8Array.from(brotliDecompressSync(await asset("files/br/" + path))))
    },
  }
  return { config, paths }
}

// Sample live buffers before each download, while preceding country decoders
// would still be pinned. Measuring after geocode() misses this regression.
if (process.argv.includes("--structured-memory")) {
  async function retained() {
    for (let i = 0; i < 3; i++) {
      await setImmediate()
      global.gc!()
    }
    return process.memoryUsage().arrayBuffers
  }
  const baseline = await retained()
  let peak = 0
  const { config } = cdn(async () => { peak = Math.max(peak, await retained() - baseline) })
  await createGeocoder({ ...config, cacheBytes: 20e6 }).geocode({ city: "San Antnio" })
  assert.ok(peak > 0 && peak <= 20e6, `Structured lookup retained ${peak} bytes`)
  process.exit(0)
}
execFileSync(process.execPath, ["--expose-gc", import.meta.filename, "--structured-memory"], { stdio: "inherit" })

const tower = await geocode("Eiffel Tower", { near: eiffel, language: "es" })
assert.ok(tower)
assert.deepEqual([tower.name, tower.country, tower.kind], ["Eiffel Tower", "FR", "sight"])
assert.deepEqual(tower.matchCode, { country: "inferred", region: "inferred", locality: "exact", postcode: "not_applicable", edits: 0 })
assert.equal(tower.formatted, "Eiffel Tower, Île-de-France, Francia")
assert.equal(tower.distanceKm, 0.06)
assert.ok(tower.id && tower.confidence >= 0.2 && tower.confidence <= 1)
const [west, south, east, north] = tower.viewport
assert.ok(west < tower.lng && tower.lng < east && south < tower.lat && tower.lat < north)
assert.equal((await geocode("Eiffel Tower"))?.id, tower.id)
const byRadius = await geocodeBatch([1, 0.01].map(radiusKm => ({ text: "Eiffel Tower", options: { near: eiffel, radiusKm } })))
assert.deepEqual(byRadius.map(hit => hit?.id ?? null), [tower.id, null])
assert.deepEqual(await candidates("Paris", { country: "FR", near: maine, radiusKm: 50 }), [])
assert.equal(await createGeocoder({ fallback: async () => tower }).geocode("asdfgh", { near: maine, radiusKm: 50 }), null)
const statue = await geocode("Statue of Liberty")
assert.ok(statue && statue.kind === "sight" && statue.country === "US" && statue.name === "Statue of Liberty")
for (const [query, name, country] of [
  ["Denzū-in", "Denzū-in Temple", "JP"],
  ["Zamek Patras", "Patras Castle", "GR"],
  ["Universidade do Tennessee", "University of Tennessee", "US"],
]) {
  const hit = await geocode(query)
  assert.deepEqual([hit?.name, hit?.country, hit?.kind], [name, country, "sight"], query)
}
assert.equal((await geocode("1600 Pennsylvania Ave NW, Washington DC 20500"))?.region, "District of Columbia")
for (const [name, country] of [
  ["France", "FR"], ["Germany", "DE"], ["Brazil", "BR"], ["United Kingdom", "GB"], ["Spain", "ES"], ["Japan", "JP"],
  ["California", "US"], ["Bavaria", "DE"], ["Tuscany", "IT"], ["Hokkaido", "JP"], ["Ontario", "CA"],
]) {
  const lower = name.toLowerCase()
  const hit = await geocode(lower)
  assert.ok(hit && hit.country === country && hit.confidence >= 0.75, lower)
  if (name === "Germany") assert.equal(hit.kind, "country")
  for (const variant of [name, name.toUpperCase()]) {
    assert.deepEqual(await geocode(variant), hit, variant)
    // A Place has no internal coverage or exact-match shortcut. Exercise the learned gate too.
    assert.equal(calibrate(variant, hit), calibrate(lower, hit), variant)
  }
}
for (const [name, country] of [
  ["California", "US"], ["Bavaria", "DE"], ["Tuscany", "IT"], ["Quebec", "CA"], ["Ontario", "CA"],
  ["Hokkaido", "JP"], ["Scotland", "GB"], ["Andalusia", "ES"], ["Guangdong", "CN"], ["Île-de-France", "FR"],
]) {
  const hit = await geocode(name)
  assert.ok(hit && hit.country === country && hit.confidence >= 0.6, `${name}: ${JSON.stringify(hit)}`)
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  assert.equal(fold(hit.name), fold(name))
  if (name === "California") assert.equal(hit.kind, "area")
}
assert.equal((await geocode("Barth Airport"))?.country, "DE")
const clockTower = await geocode("Zytturm")
assert.deepEqual([clockTower?.country, clockTower?.kind], ["CH", "sight"])
assert.equal((await geocode("Portland", { country: "us", near: maine }))?.region, "Maine")
assert.equal((await geocode("962 12 Krné", { country: "SK" }))?.postcode, "96212")
assert.equal((await geocode("Hamilton 08610", { country: "US" }))?.region, "New Jersey")
const zip = await geocode("75008", { country: "FR" })
assert.ok(zip && zip.confidence > 0.5)
assert.deepEqual([zip.name, zip.kind, zip.postcode], ["Paris", "postcode", "75008"])
assert.equal(await geocode("75008", { country: "FR", minConfidence: 0.99 }), null)
assert.equal((await geocode("Suva", { country: "FJ", bbox: acrossPacific }))?.name, "Suva")
assert.equal(await geocode("Paris", { countries: ["FR"], bbox: acrossPacific }), null)
assert.equal(await geocode("San Juan", { countries: ["US"], bbox: [-68, 17, -65, 19] }), null)
assert.equal((await geocode("San Juan", { countries: ["US", "PR"], bbox: [-68, 17, -65, 19] }))?.country, "PR")
assert.equal(await geocode("Eiffel Tower", { countries: ["US", "GB", "DE", "IT"], bbox: [2, 48, 3, 49] }), null)
assert.equal((await geocode("New York", { country: "US", kinds: ["area"] }))?.kind, "area")
assert.equal(await geocode("New York", { country: "US", kinds: ["postcode"] }), null)

const texas = await geocode("テキサス")
assert.deepEqual([texas?.name, texas?.kind, texas?.country], ["Texas", "area", "US"])
const london = await geocode("Londno")
assert.deepEqual([london?.name, london?.country, london?.matchCode.locality], ["London", "GB", "fuzzy"])
for (const [text, name] of [
  ["12 Rue de la Paix, 75002", "Paris"], ["3 Rue Victor Hugo 33000", "Bordeaux"],
  ["45 Avenue Jean Jaurès 69007", "Lyon"], ["10 rue des Lilas 59000", "Lille"],
  ["8 Boulevard Haussmann 75009", "Paris 09"], ["22 Rue de la République 69002", "Lyon 02"],
  ["5 Place Bellecour 69002", "Lyon 02"], ["5 Place Bellecour, 69002", "Lyon 02"],
  ["Rue de la Paix, 75002", "Paris"], ["10 Rue Victor Hugo, 33000", "Bordeaux"],
]) {
  const hit = await geocode(text)
  assert.deepEqual([hit?.country, hit?.name, hit?.kind, hit?.postcode, hit?.matchCode.postcode],
    ["FR", name, "postcode", text.slice(-5), "exact"], text)
}

for (const text of ["Audi 80331", "Password 90210", "Client 75008", "model 23577", "asdfgh", "241105", "1024 MB"])
  assert.equal(await geocode(text), null, text)
for (const [text, country] of [["Audi 80331", "DE"], ["Password 90210", "US"], ["Client 75008", "FR"], ["model 23577", "PK"], ["asdfgh", "DE"]])
  assert.equal(await geocode(text, { country }), null, `${text} (${country})`)

for (const options of [
  { country: "USA" }, { countries: [] }, { countries: ["US", "Bad"] }, { countries: "US" },
  { near: { lat: 91, lng: 0 } }, { near: { lat: 0, lng: "12" } }, { bbox: [-181, 0, 180, 90] },
  { bbox: [0, 10, 1, 9] }, { bbox: [0, 0, 1] }, { kinds: ["road"] }, { minConfidence: NaN },
  { minConfidence: -0.1 }, { minConfidence: 1.1 }, { limit: 0 }, { limit: 21 }, { limit: 1.5 },
]) {
  // Exercise the JavaScript API with values that TypeScript would already reject.
  await assert.rejects(candidates("Paris", options as CandidateOptions), TypeError, JSON.stringify(options))
}
await assert.rejects(suggest("Par", { limit: -1 }), TypeError)
for (const radiusKm of [0, -1, NaN, Infinity]) await assert.rejects(suggest("Par", { radiusKm }), TypeError)
await assert.rejects(geocodeBatch(["Paris"], { concurrency: 0 }), TypeError)
// @ts-expect-error Batch options need a query or text.
await assert.rejects(geocodeBatch([{ options: { country: "US" } }]), TypeError)

const darwin = await geocode("Darwin nt")
assert.deepEqual([darwin?.name, darwin?.country], ["Darwin", "AU"])
for (const text of ["darwin nt", "DARWIN NT"]) assert.deepEqual(await geocode(text), darwin)

assert.equal(await geocode({}), null)
assert.equal(await geocode({ city: " ", postcode: "   " }), null)
await assert.rejects(geocode(null!), TypeError)
assert.equal(await geocode({ country: "Atlantis", city: "Paris" }), null)
assert.equal((await geocode({ country: "fr" }))?.kind, "country")
for (const country of ["SG", "LU", "MC"]) {
  const hit = await geocode({ country })
  assert.deepEqual([hit?.kind, hit?.country], ["country", country])
  assert.deepEqual(await candidates({ country }, { kinds: ["town", "country"] }), [hit])
  assert.equal(await geocode({ country }, { kinds: ["town"] }), null)
}
// Exercise every active pack, including names that differ between GeoNames and ICU.
const info = await readFile(new URL("../../../datasets/geonames/countryInfo.txt", import.meta.url), "utf8")
const countries = info.split("\n").filter(line => line && !line.startsWith("#") && !/^(AN|CS)\t/.test(line))
  .map(line => line.split("\t"))
assert.equal(countries.length, 250)
const english = new Intl.DisplayNames("en", { type: "region" })
for (const [code, iso3, , , name] of countries) {
  const names = [code, iso3, name, english.of(code)]
  const nations = await geocodeBatch(names.map(country => ({ country })))
  assert.deepEqual(nations.map(hit => hit?.country), names.map(() => code), names.join(", "))
}
for (const [country, expected] of [
  ["NA", "NA"], ["UK", "GB"], ["U.K.", "GB"], ["U.S.", "US"], ["U.S.A.", "US"],
  ["United States of America", "US"], [" Deutschland ", "DE"], ["España", "ES"], ["Brasil", "BR"],
  ["Türkiye", "TR"], ["South Korea", "KR"], ["Republic of Korea", "KR"], ["Holland", "NL"], ["日本", "JP"],
]) assert.equal((await geocode({ country }))?.country, expected, country)
assert.equal(await geocode({ country: "N/A" }), null)
for (const placeholder of ["Remote", "earth", "None", "other", "hybrid"]) {
  assert.equal(await geocode(placeholder), null, placeholder)
  assert.equal(await geocode({ city: placeholder }), null, placeholder)
}
for (const placeholder of [
  "fully   REMOTE", "work from home", "WFH", "worldwide", "global", "international",
  "anywhere", "everywhere", "N/A", "NA", "null", "nil", "unknown", "unspecified",
  "TBD", "TBA", "virtual", "online", "distributed", "-", "--", "?",
]) {
  assert.equal(await geocode(placeholder), null, placeholder)
  assert.equal(await geocode({ city: placeholder, country: "USA" }), null, placeholder)
}
assert.deepEqual(await candidates("Remote", { country: "US" }), [])
assert.equal(await geocode({ city: "Remote", country: "USA" }), null)
assert.equal(await geocode("Unknown, France"), null)
assert.equal(await geocode("Remote, France"), null)
for (const text of ["Berlin Logistics GmbH", "Tokyo Marine Advisors", "Remote (US)", "Order #41820", "https://docs.invalid/lyon",
  "Berlin AB", "Berlin Logistics AG", "Siemens AG", "Equinor ASA"])
  assert.equal(await geocode(text), null, text)
assert.equal(await geocode({ street: "Berlin Logistics GmbH" }), null)
assert.equal(await geocode({ street: "Berlin AB" }), null)
assert.equal((await geocode("Acme GmbH, Friedrichstraße 10, Berlin"))?.name, "Berlin")
assert.equal((await geocode("Tripoli University Hospital, Zintan, Libya"))?.name, "Zintan")
assert.equal((await geocode("Calgary AB"))?.region, "Alberta")
assert.equal((await geocode("Bogotá Distrito Capital"))?.country, "CO")
for (const [query, name, region, country] of [
  [{ city: "Austin", region: "CA" }, "Austin", "California", "US"],
  [{ city: "Austin", region: "IN" }, "Austin", "Indiana", "US"],
  ["Acme Corp, 123 Main St, Austin, TX", "Austin", "Texas", "US"],
  ["Acme GmbH, 123 Main St, Austin, TX", "Austin", "Texas", "US"],
  [{ city: "Earth", region: "TX", postcode: "79031", country: "US" }, "Earth", "Texas", "US"],
  [{ city: "Earth", country: "US" }, "Earth", "Texas", "US"],
  [{ city: "Remote", region: "OR", country: "US" }, "Remote", "Oregon", "US"],
  ["Remote, OR", "Remote", "Oregon", "US"],
  [{ city: "None", country: "IT" }, "None", "Piemonte", "IT"],
  ["None, Italy", "None", "Piemonte", "IT"],
] as const) {
  const hit = await geocode(query)
  assert.deepEqual([hit?.name, hit?.region, hit?.country, hit?.matchCode.locality], [name, region, country, "exact"])
  if (typeof query !== "string" && "postcode" in query) assert.equal(hit?.postcode, query.postcode)
}
for (const [text, city, country] of [
  ["Aarau, AG", "Aarau", "CH"], ["St. John's, AG", "Saint John’s", "AG"], ["Pago Pago, AS", "Pago Pago", "AS"],
  ["NYC", "New York City", "US"], ["NYC, NY", "New York City", "US"], ["SF, CA", "San Francisco", "US"],
  ["LA, CA", "Los Angeles", "US"], ["DC", "Washington", "US"], ["Washington DC", "Washington", "US"],
  ["Washington, D.C.", "Washington", "US"], ["CDMX", "Mexico City", "MX"], ["LDN, UK", "London", "GB"],
  ["Philly, PA", "Philadelphia", "US"], ["Vegas, NV", "Las Vegas", "US"], ["NOLA, LA", "New Orleans", "US"],
  ["ATL, GA", "Atlanta", "US"], ["HTX, TX", "Houston", "US"], ["ATX, TX", "Austin", "US"],
]) {
  const place = await geocode(text)
  assert.deepEqual([place?.name, place?.country, place?.kind], [city, country, "town"], text)
}
assert.equal((await geocode({ city: "Nola", country: "ITA" }))?.name, "Nola")
assert.equal((await geocode({ city: "LA", region: "CA", country: "US" }))?.name, "Los Angeles")
assert.equal(await geocode({ city: "SF", region: "NY", country: "USA" }), null)
for (const [text, postcode, name] of [
  ["94105-1234", "94105", "San Francisco"], ["10001-0001", "10001", "New York"],
  ["02110-1301", "02110", "Boston"], ["Austin, TX 78701-3214", "78701", "Austin"],
]) {
  for (const hit of [await geocode(text), await geocode({ postcode: text.slice(-10), country: "USA" })])
    assert.deepEqual([hit?.name, hit?.postcode, hit?.matchCode.postcode], [name, postcode, "exact"], text)
}
assert.equal(await geocode("Boston, MA 94105-1234"), null)
assert.deepEqual(await candidates("Los Angeles, CA 94105-1234"), [])
const illinois = await geocode({ city: "Springfield", region: "IL", country: "US" })
assert.deepEqual([illinois?.name, illinois?.region, illinois?.country], ["Springfield", "Illinois", "US"])
assert.deepEqual(illinois?.matchCode, { country: "exact", region: "exact", locality: "exact", postcode: "not_applicable", edits: 0 })
assert.deepEqual(await geocode({ postcode: "75008", country: "France" }), zip)
assert.deepEqual(zip.matchCode, { country: "exact", region: "inferred", locality: "inferred", postcode: "exact", edits: 0 })
const tokyo = await geocode({ country: "JP", postcode: "100-0001" })
assert.equal(tokyo?.postcode, "1000001")
assert.equal(tokyo?.matchCode.locality, "inferred")
const guessed = await geocode("1008999", { country: "JP" })
assert.equal(guessed?.matchCode.postcode, "fuzzy")
assert.equal(await geocode({ country: "JP", postcode: "1008999" }), null)
const address = { street: "100 Main St", city: "San Francisco", region: "CA", postcode: "94105", country: "US" }
const sf = await geocode(address)
assert.deepEqual([sf?.name, sf?.region, sf?.postcode, sf?.country], ["San Francisco", "California", "94105", "US"])
assert.deepEqual(sf?.matchCode, { country: "exact", region: "exact", locality: "exact", postcode: "exact", edits: 0 })
assert.deepEqual(await geocode({ ...address, country: "United States" }), sf)
assert.deepEqual(await geocode({ ...address, city: "SF", country: "USA", postcode: "94105-1234" }), sf)
assert.equal(await geocode({ ...address, region: "NY" }), null)
assert.equal(await geocode({ ...address, postcode: "90001" }), null)
assert.equal(await geocode({ city: "New York", country: "US", postcode: "07030" }), null)
assert.equal(await geocode({ city: "San Francisco", region: "CA", country: "US", postcode: "94080" }), null)
assert.equal((await geocode({ city: "New York", country: "US", postcode: "11201" }))?.name, "New York City")
assert.equal((await geocode({ city: "Queens", country: "US", postcode: "11375" }))?.name, "Queens")
assert.equal(await geocode({ city: "Queens", country: "US", postcode: "11201" }), null)
assert.equal((await geocode({ city: "Lyon", country: "FR", postcode: "69002" }))?.matchCode.postcode, "exact")
assert.equal((await geocode({ city: "Fukuoka", country: "JP", postcode: "812-0011" }))?.matchCode.postcode, "exact")
assert.equal(await geocode({ city: "Suwon", country: "KR", postcode: "17960" }), null)
assert.equal(await geocode({ city: "Anyós", country: "AD", postcode: "AD300" }), null)
const conflict = { city: "Miami", region: "New York", postcode: "10001", country: "US" }
assert.equal(await geocode(conflict), null)
assert.deepEqual(await candidates(conflict), [])
assert.equal(await geocode({ ...conflict, city: undefined, locality: "Miami" }), null)
const newYork = { city: "New York", region: "NY", postcode: "10001", country: "US" }
const sanFrancisco = { city: "San Francisco", region: "CA", postcode: "94105", country: "US" }
const cities = await geocodeBatch([conflict, sanFrancisco, newYork])
assert.deepEqual(cities.map(p => p && [p.name, p.postcode, p.matchCode.locality]),
  [null, ["San Francisco", "94105", "exact"], ["New York", "10001", "exact"]])
assert.equal((await geocode({ ...newYork, city: "NYC" }))?.name, "New York")
assert.equal(await geocode({ ...newYork, locality: "Miami" }), null)
assert.equal(await geocode({ ...newYork, city: "Miami New York" }), null)
assert.equal(await geocode(address, { countries: ["FR"] }), null)
assert.equal((await geocode({ postcode: "94105", region: "CA", country: "us" }))?.name, "San Francisco")
assert.equal(await geocode({ postcode: "94105", region: "NY", country: "us" }), null)
assert.equal((await geocode({ city: "Munich", region: "Bayern", country: "DE" }))?.region, "Bavaria")
assert.equal((await geocode({ city: "Düsseldorf", region: "07", country: "DE" }))?.region, "North Rhine-Westphalia")
assert.equal((await geocode({ city: "Agat", region: "Agat", country: "GU" }))?.name, "Agat Village")
assert.equal((await geocode({ city: "Kuldīga", region: "Kuldīga Municipality", country: "LV" }))?.region, "Kuldīgas novads")
assert.equal(await geocode({ city: "Valmiera", region: "Valm", country: "LV" }), null)
const embedded = await geocode({ city: "Almaty 050000", country: "KZ" })
assert.deepEqual([embedded?.name, embedded?.matchCode.postcode], ["Almaty", "inferred"])
assert.equal(await geocode({ city: "Almaty 05000", country: "KZ" }), null)
assert.equal(await geocode({ city: "Almaty", country: "KZ", postcode: "050000" }), null)
const typoCity = await geocode({ street: "Floor 2, Am Sandtorkai 3", city: "Hambug", region: "Hamburg", country: "DE" })
assert.deepEqual([typoCity?.name, typoCity?.matchCode.locality, typoCity?.matchCode.edits], ["Hamburg", "fuzzy", 1])
const district = await geocode({ city: "Toronto", region: "Ontario", postcode: "M5V 3L9", country: "CA" })
assert.deepEqual([district?.name, district?.postcode, district?.matchCode.postcode], ["Toronto", "M5V3L9", "inferred"])
const repaired = await geocodeBatch([
  { city: "California", region: "San Jose", country: "US" },
  { city: "Paris 75008", country: "France" },
  { city: "Munich", region: "DE" },
])
assert.deepEqual(repaired.map(p => [p?.name, p?.matchCode.locality]), [
  ["San Jose", "inferred"], ["Paris", "inferred"], ["Munich", "inferred"],
])
assert.equal(repaired[1]?.postcode, "75008")
assert.equal(repaired[2]?.matchCode.region, "inferred")
assert.equal(sf?.timezone, "America/Los_Angeles")
assert.deepEqual(await candidates({ ...address, region: "NY" }), [])
assert.deepEqual(await candidates({ locality: "Springfield", region: "IL", country: "US" }), [illinois])
assert.equal(await geocode(address, { country: "FR" }), null)
assert.deepEqual(await geocodeBatch([
  address, { query: { locality: "Springfield", region: "IL" }, options: { country: "US" } },
  { text: "75008", options: { country: "FR" } }, { ...address, postcode: "90001" },
]), [sf, illinois, zip, null])
const typo = await geocode("San Francsico", { country: "US" })
assert.equal(typo?.name, "San Francisco")
assert.deepEqual(typo?.matchCode, { country: "exact", region: "inferred", locality: "fuzzy", postcode: "not_applicable", edits: 1 })
const misspelled = await geocode("San Fransisco, CA")
assert.deepEqual([misspelled?.name, misspelled?.matchCode.locality, misspelled?.matchCode.edits], ["San Francisco", "fuzzy", 1])

const louvre = await candidates("Louvre", { country: "FR", kinds: ["sight"], limit: 2 })
assert.equal(louvre.length, 2)
assert.notEqual(louvre[0].id, louvre[1].id)
assert.ok(louvre.every(h => h.kind === "sight" && Math.abs(h.lat - 48.86) < 0.05 && Math.abs(h.lng - 2.34) < 0.05))
const springfields = await candidates("Springfield", { country: "US", limit: 20 })
assert.equal(springfields.length, 20)
assert.ok(springfields.every(h => h.matchCode.country === "exact" && h.matchCode.region === "inferred"))
assert.equal(new Set(springfields.map(h => h.id)).size, 20)
const confident = await candidates("Springfield", { country: "US", minConfidence: 0.7, limit: 12 })
assert.ok(confident.length > 0 && confident.length < 12 && confident.every(h => h.confidence >= 0.7))
const oregon = await candidates("Springfield", { country: "US", bbox: [-124, 43, -122, 45], limit: 1 })
assert.equal(oregon[0]?.region, "Oregon")

const batch = await geocodeBatch(["Berlin", "asdfgh", { text: "75008", options: { country: "FR" } }, "Berlin"], { concurrency: 2 })
assert.deepEqual(batch.map(h => h?.country ?? null), ["DE", null, "FR", "DE"])
assert.equal(batch[2]?.postcode, "75008")
assert.deepEqual(await geocodeBatch([]), [])
assert.ok(batch[0] && batch[3])
batch[0].name = "changed"
batch[0].matchCode.locality = "fuzzy"
assert.equal(batch[3].name, "Berlin")
assert.equal(batch[3].matchCode.locality, "exact")
assert.notEqual(batch[0].viewport, batch[3].viewport)
const airport = await geocode("JFK"), lower = await geocode("jfk")
assert.equal(airport?.name, "New York")
assert.deepEqual(await geocodeBatch(["JFK", "jfk"]), [airport, lower])
assert.deepEqual(await geocodeBatch(["jfk", "JFK"]), [lower, airport])
{
  const calls: string[] = []
  const local = createGeocoder({ fallback: async (text, opts) => {
    calls.push(text + "/" + opts.country)
    return null
  } })
  // The first two misses overlap. The last one reuses a settled miss, with reordered options.
  const repeated = ["asdfgh", { text: "  asdfgh ", options: { country: "fr" } },
    { query: "asdfgh", options: { country: "DE" } }, { text: "asdfgh", options: { language: "en", country: "FR" } }]
  assert.deepEqual(await local.geocodeBatch(repeated, { concurrency: 2, country: "FR", language: "en" }), [null, null, null, null])
  assert.deepEqual(calls.sort(), ["asdfgh/DE", "asdfgh/FR"])
  await local.geocodeBatch(["asdfgh"], { country: "FR" })
  assert.equal(calls.length, 3)
  const misses = await local.geocodeBatch([
    { city: "asdfgh", country: "United States" }, { country: "USA", locality: " asdfgh " },
  ])
  assert.deepEqual(misses, [null, null])
  assert.equal(calls.length, 4)
  await local.geocodeBatch([{ city: "asdfgh" }, { city: "AsDfGh" }])
  assert.deepEqual(calls.slice(4).sort(), ["AsDfGh/undefined", "asdfgh/undefined"])
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(local.geocodeBatch(["Paris", { text: "Paris", options: { signal: controller.signal } }],
    { concurrency: 1, country: "FR" }), { name: "AbortError" })
}
await preload({ reverse: true, suggest: true })
assert.equal((await suggest("Eiff", { kinds: ["sight"] }))[0]?.name, "Eiffel Tower")
const nearby = await reverseGeocode(eiffel.lat, eiffel.lng, { landmarks: "load", radiusMeters: 200, landmarkLimit: 1 })
assert.equal(nearby?.formatted, "Paris, Île-de-France, France")
assert.equal(nearby.distanceKm, 3.55)
assert.deepEqual(nearby.landmarks?.map(h => h.name), ["Eiffel Tower"])
assert.equal((await reverseGeocode(41.9033, 12.4533))?.formatted, "Vatican City")
const reverse = await reverseGeocodeBatch([{ lat: 70, lng: -108 }, { lat: 0, lng: -140 }, eiffel])
assert.deepEqual(reverse.map(h => h?.name ?? null), ["Nunavut", null, "Paris"])
assert.equal(reverse[0]?.distanceKm, null)
assert.equal(reverse[1], null)

async function autocomplete() {
  const { config, paths } = cdn()
  const sdk = createGeocoder(config)
  for (const [query, edits] of [["San Fransisco", 1], ["San Fransico", 2]] as const) {
    const [hit] = await sdk.suggest(query)
    assert.deepEqual([hit?.name, hit?.matchCode.locality, hit?.matchCode.edits], ["San Francisco", "fuzzy", edits])
  }
  const worldwide = [["San Fr", "San Francisco"], ["Tok", "Tokyo"], ["Par", "Paris"], ["Beij", "Beijing"], ["Eiff", "Eiffel Tower"]]
  for (const [prefix, expected] of worldwide) {
    const results = await sdk.suggest(prefix)
    assert.ok(results.some(h => h.name === expected), prefix)
    assert.equal(new Set(results.map(h => h.id)).size, results.length, prefix)
    assert.ok(results.length <= 5 && results.every(h => h.matchedBy === "global" && Number.isFinite(h.score) && Array.isArray(h.highlights)))
  }
  for (const [prefix, name, country, region] of [
    ["Springfield, IL", "Springfield", "US", "Illinois"], ["Paris, TX", "Paris", "US", "Texas"],
    ["Cambridge, UK", "Cambridge", "GB", "England"], ["San Frans", "San Francisco", "US"],
    ["Tokoy", "Tokyo", "JP"], ["Eifel", "Eiffel Tower", "FR"], ["Liberty", "Statue of Liberty", "US"],
    ["Fuji", "Mount Fuji", "JP"], ["富士山", "Mount Fuji", "JP"], ["Qui ", "Qui Nhon", "VN"],
  ]) {
    const [first] = await sdk.suggest(prefix)
    assert.deepEqual([first?.name, first?.country], [name, country], prefix)
    if (prefix === "Tokoy") assert.deepEqual(first.highlights, [])
    if (region) assert.equal(first.region, region, prefix)
  }
  const near = { lat: 39.8, lng: -89.65 }
  const local = await sdk.suggest("Springfield", { near, radiusKm: 50 })
  assert.equal(local[0]?.region, "Illinois")
  assert.ok(local.every(hit => hit.distanceKm! <= 50))
  const pacific = await sdk.suggest("Auck", { countries: ["NZ", "AU", "FJ", "US"], bbox: acrossPacific, kinds: ["town"] })
  assert.equal(pacific[0]?.name, "Auckland")
  assert.ok(pacific.every(h => h.kind === "town" && (h.lng >= 170 || h.lng <= -170)))
  assert.deepEqual(paths, ["suggest.bin"])
  const german = await sdk.suggest("munchen", { country: "DE", near: { lat: 48.16, lng: 11.42 }, radiusKm: 1 })
  assert.deepEqual(german.map(h => [h.name, h.highlights]), [["München", [[0, 7]]]])
  assert.deepEqual(await sdk.suggest("Louv", { country: "FR", kinds: ["sight"], near: maine, radiusKm: 50 }), [])
  for (const [prefix, country] of [["941", "US"], ["021", "US"], ["SW1A", "GB"]]) {
    const results = await sdk.suggest(prefix, { country, kinds: ["postcode"], limit: 3 })
    assert.ok(results.length && results.length <= 3, prefix)
    if (prefix === "021") assert.equal(new Set(results.map((h) => h.postcode)).size, 3)
    assert.ok(results.every(h => h.country === country && h.kind === "postcode" && h.postcode?.startsWith(prefix) && h.matchedBy === "pack"))
  }
  for (const [prefix, country, pattern] of [["東京", "JP", /^Tokyo/], ["渋谷", "JP", /^Shibuya/], ["München", "DE", /^(München|Munich)$/]] as const)
    assert.ok((await sdk.suggest(prefix, { country })).some(h => h.country === country && pattern.test(h.name)), prefix)
  for (const [prefix, country] of [["9410", "US"], ["150000", "JP"]]) {
    const hits = await sdk.suggest(prefix, { country, kinds: ["postcode"], limit: 20 })
    assert.ok(hits.every(h => h.postcode?.startsWith(prefix)))
    assert.equal(new Set(hits.map(h => h.postcode)).size, hits.length)
    assert.equal(hits.length, country === "JP" ? 3 : 7)
  }
  const us = await sdk.suggest("United States", { country: "US", limit: 20 })
  assert.deepEqual(us.filter(h => h.name === "United States").map(h => h.kind), ["country"])
  const scoped = await sdk.suggest("Port", { countries: ["US", "CA"], bbox: [-71, 43, -70, 44], kinds: ["town"], limit: 1, near: maine })
  assert.equal(scoped[0]?.region, "Maine")
  assert.ok(scoped[0].distanceKm! < 2)
  for (const [code, state] of [["MI", "Michigan"], ["FL", "Florida"]]) {
    const [hit] = await sdk.suggest("Springfield, " + code, { country: "US" })
    assert.deepEqual([hit?.name, hit?.region], ["Springfield", state])
  }
  for (const [raw, name] of [["綴喜郡", "Tsuzuki-gun"], ["員弁郡", "Inabe-gun"]]) {
    const [hit] = await sdk.suggest(raw, { country: "JP" })
    assert.deepEqual([hit?.name, hit?.matchedBy], [name, "pack"])
  }
  const asturias = await sdk.suggest("Asturias", { country: "ES" })
  assert.ok(asturias.length > 1 && asturias.every((hit, i) => !i || hit.score <= asturias[i - 1].score))
  assert.equal((await sdk.suggest("Golden Gate", { country: "US" }))[0]?.name, "Golden Gate")
  const texas = await sdk.suggest("Paris, TX", { country: "US" })
  assert.equal(texas[0]?.name, "Paris")
  assert.ok(texas.every(hit => hit.region === "Texas"))
  assert.deepEqual(await sdk.suggest("Paris, TX", { country: "FR" }), [])
  const before = paths.length
  assert.ok((await sdk.suggest("941")).some(h => h.kind === "postcode" && h.country === "US"))
  assert.equal(paths.length, before)
  const louvre = await sdk.suggest("Louv", { country: "FR", kinds: ["sight"] })
  assert.ok(louvre.some(h => h.name === "Louvre Museum"))
  assert.deepEqual(louvre.find(h => h.matchedBy === "sight")?.highlights, [[0, 4]])
  assert.ok(!paths.includes("router.bin"))
  await sdk.suggest("Auckland", { loadPacks: true })
  assert.ok(paths.includes("NZ.bin"))

  const queries: [string, SuggestOptions?][] = worldwide.map(([prefix]) => [prefix])
  for (const [prefix, country] of [["941", "US"], ["021", "US"], ["SW1A", "GB"], ["東京", "JP"], ["渋谷", "JP"], ["München", "DE"], ["Louv", "FR"]])
    queries.push([prefix, { country }])
  for (const query of queries) await sdk.suggest(...query)
  const times = []
  for (let i = 0; i < 240; i++) {
    const start = performance.now()
    await sdk.suggest(...queries[i % queries.length])
    times.push(performance.now() - start)
  }
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]
  console.log(`suggest.bin ${manifest.files.suggest.br} bytes brotli, warm p95 over ${times.length} global and scoped calls ${p95.toFixed(3)} ms`)
  assert.ok(p95 < 10)
}

async function autoPreload() {
  const previous = process.env.TZ
  try {
    process.env.TZ = "America/New_York"
    const { config, paths } = cdn()
    const sdk = createGeocoder(config)
    await sdk.preload({ auto: true, country: "JP" })
    assert.deepEqual(paths, ["words.bin", "JP.bin"])
    await sdk.preload({ auto: true })
    assert.deepEqual(paths.slice(2), ["US.bin", "US-sights.bin"])
    assert.ok((await sdk.suggest("941", { kinds: ["postcode"] })).some(hit => hit.country === "US"))
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

async function concurrentBorrowers(cacheBytes: number) {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const { config, paths } = cdn(async path => {
    if (path !== "FR.bin") return
    started.resolve()
    await release.promise
  })
  const sdk = createGeocoder({ ...config, cacheBytes })
  // FR's lazy region lookup runs after DE loads, by which time both other borrowers have left.
  const results = sdk.suggest("Tour Eiffel", { countries: ["FR", "DE"], kinds: ["sight"] })
  await started.promise
  const preloaded = sdk.preload({ country: "FR" })
  const controller = new AbortController()
  const cancelled = sdk.preload({ country: "FR", signal: controller.signal })
  controller.abort()
  await assert.rejects(cancelled, { name: "AbortError" })
  release.resolve()
  await preloaded
  const [tower] = await results
  assert.deepEqual([tower.name, tower.region, tower.matchedBy], ["Eiffel Tower", "Île-de-France", "sight"])
  assert.equal(paths.filter(path => path === "FR.bin").length, 1)
  assert.equal((await sdk.geocode("Lyon", { country: "FR" }))?.name, "Lyon")
  assert.equal(paths.filter(path => path === "FR.bin").length, 2)
}

async function lifecycle() {
  const started = Promise.withResolvers<void>(), release = Promise.withResolvers<void>()
  const { config, paths } = cdn(async path => {
    if (path !== "FR.bin") return
    started.resolve()
    await release.promise
  })
  const sdk = createGeocoder(config)
  const controller = new AbortController()
  const cancelled = sdk.geocode("Paris", { country: "FR", signal: controller.signal })
  await started.promise
  const other = sdk.geocode("Lyon", { country: "FR" })
  controller.abort()
  await assert.rejects(cancelled, { name: "AbortError" })
  release.resolve()
  assert.equal((await other)?.name, "Lyon")
  assert.equal((await sdk.geocode("Paris", { countries: ["FR", "DE"] }))?.country, "FR")
  assert.ok(!paths.includes("router.bin"))
  assert.equal(paths.filter(p => p === "FR.bin").length, 1)
  await assert.rejects(sdk.geocodeBatch(["Paris"], { signal: controller.signal }), { name: "AbortError" })
  await sdk.clearCache()
  await sdk.preload({ reverse: true })
  const before = paths.length
  const cold = await sdk.reverseGeocode(eiffel.lat, eiffel.lng, { landmarks: "loaded" })
  assert.ok(!cold?.landmarks?.length)
  assert.equal(paths.length, before)
  await sdk.reverseGeocode(eiffel.lat, eiffel.lng, { landmarks: "load" })
  const after = paths.length
  assert.ok(after > before)
  assert.equal((await sdk.reverseGeocode(eiffel.lat, eiffel.lng, { landmarks: "loaded" }))?.landmarks?.[0]?.name, "Eiffel Tower")
  assert.equal(paths.length, after)
  const liberty = await sdk.reverseGeocode(40.6892, -74.0445, { landmarks: "load", radiusMeters: 150 })
  assert.equal(liberty?.landmarks?.[0]?.name, "Statue of Liberty")
  assert.ok(paths.includes("US-sights.bin"))
  await sdk.preload({ country: "US", router: true })
  assert.ok(paths.includes("router.bin") && paths.includes("US.bin"))
  const small = createGeocoder({ ...config, cacheBytes: 20e6 })
  const start = paths.length
  const nearby = await small.reverseGeocode(40.6892, -74.0445, { landmarks: "load", radiusMeters: 150 })
  assert.equal(nearby?.landmarks?.[0]?.name, "Statue of Liberty")
  assert.ok(!paths.slice(start).includes("US.bin"))
  // A reload must promote an evicted pack even if its old decoder is still alive.
  await small.preload({ country: "FR" })
  await small.preload({ country: "JP" })
  await small.preload({ country: "FR" })
  const again = await small.reverseGeocode(eiffel.lat, eiffel.lng, { landmarks: "loaded" })
  assert.equal(again?.landmarks?.[0]?.name, "Eiffel Tower")
  const isolated = createGeocoder(config)
  const city = await isolated.geocode("San Juan")
  const first = await isolated.geocode("Empire State Building", { country: "US" })
  assert.equal(first?.name, "Empire State Building")
  assert.equal(paths.filter(p => p === "US.bin").length, 2)
  await isolated.suggest("Statue of L", { country: "US" })
  await isolated.geocode("Tokyo")
  assert.deepEqual(await isolated.geocode("Empire State Building", { country: "US" }), first)
  assert.deepEqual(await isolated.geocode("San Juan"), city)
}

async function degraded() {
  const unavailable = () => new Response(null, { status: 503 })
  const offline = cdn(async path => path.startsWith("world-") ? unavailable() : undefined)
  const local = createGeocoder(offline.config)
  for (const [name, country] of [["Berlin", "DE"], ["Paris", "FR"], ["Tokyo", "JP"]]) {
    const hit = await local.geocode(name)
    assert.deepEqual([hit?.name, hit?.country], [name, country])
  }
  assert.ok(offline.paths.some(path => path.startsWith("world-")))

  const failed = cdn(async path => path === "US.bin" ? unavailable() : undefined)
  const sdk = createGeocoder(failed.config)
  for (const [name, region] of [["San Francisco", "California"], ["Chicago", "Illinois"], ["Boston", "Massachusetts"]]) {
    const hit = await sdk.geocode(name, { country: "US" })
    assert.deepEqual([hit?.country, hit?.region], ["US", region], name)
  }
  assert.ok(failed.paths.includes("PR.bin") && failed.paths.some(p => p.startsWith("world-")))

  let attempts = 0
  const flaky = cdn(async path => path === "US.bin" && ++attempts === 2 ? unavailable() : undefined)
  const cold = createGeocoder({ ...flaky.config, cacheBytes: 0 })
  const sights = await cold.suggest("Tour Eiffel", { country: "FR", kinds: ["sight"] })
  assert.ok(sights.some(h => h.name === "Eiffel Tower"))
  assert.equal((await cold.geocode("Empire State Building", { country: "US" }))?.name, "Empire State Building")
  assert.equal(attempts, 1)
  assert.equal((await cold.geocode("San Francisco", { country: "US" }))?.region, "California")
  assert.equal(attempts, 2)

  const small = createGeocoder({ ...flaky.config, cacheBytes: 20e6 })
  await small.reverseGeocode(eiffel.lat, eiffel.lng)
  await small.reverseGeocode(eiffel.lat, eiffel.lng)
  assert.equal(flaky.paths.filter(p => p === "reverse-map.bin.bin").length, 2)
}

async function persistence() {
  const { config, paths } = cdn()
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches")
  const bucket = "geocodelm:" + manifest.buildId
  const entries = new Map<string, Response>()
  const deleted: string[] = []
  const storage = {
    async open(name: string) {
      assert.equal(name, bucket)
      return {
        async match(key: string) { return entries.get(String(key))?.clone() },
        async delete(key: string) { deleted.push(key); return entries.delete(key) },
        async put(key: string, value: Response) { entries.set(String(key), value.clone()) },
      }
    },
    async delete(name: string) {
      assert.equal(name, bucket)
      entries.clear()
      return true
    },
  }
  try {
    Object.defineProperty(globalThis, "caches", { value: storage, configurable: true })
    const persistent = () => createGeocoder({ ...config, cache: "persistent" })
    const key = config.baseUrl + "/suggest.bin"
    const broken = createGeocoder({ ...config, cache: "persistent", fetch: async () => new Response(new Uint8Array(8)) })
    await assert.rejects(broken.preload({ suggest: true }), /Invalid asset/)
    assert.ok(!entries.has(key))
    await persistent().preload({ suggest: true })
    assert.ok(entries.has(key))
    const another = persistent()
    await another.suggest("Par")
    assert.deepEqual(paths, ["suggest.bin"])
    entries.set(key, new Response(new Uint8Array(8)))
    assert.equal((await persistent().suggest("Par"))[0]?.name, "Paris")
    assert.deepEqual(deleted, [key])
    assert.equal((await entries.get(key)!.clone().arrayBuffer()).byteLength, manifest.files.suggest.raw)
    await another.clearCache()
    assert.equal(entries.size, 0)
    await another.suggest("Par")
    assert.equal(paths.length, 3)
    Object.defineProperty(globalThis, "caches", { get() { throw new Error("Private browsing") }, configurable: true })
    assert.ok((await persistent().suggest("Par")).some(h => h.name === "Paris"))
  } finally {
    if (original) Object.defineProperty(globalThis, "caches", original)
    else Reflect.deleteProperty(globalThis, "caches")
  }
}

await autocomplete()
await autoPreload()
await concurrentBorrowers(0)
await concurrentBorrowers(2e6)
await lifecycle()
await degraded()
await persistence()
const { config, paths } = cdn()
assert.equal(await createGeocoder({ ...config, fallback: "none" }).geocode("asdfgh"), null)
assert.ok(!paths.some(p => p.startsWith("world-")))
const custom = createGeocoder({ fallback: async text => text === "asdfgh" ? tower : null })
assert.deepEqual(await custom.geocode("asdfgh"), tower)
assert.equal(await custom.geocode("ASDFGH"), null)
assert.deepEqual(await custom.geocodeBatch(["asdfgh", "ASDFGH"]), [tower, null])
assert.deepEqual(await custom.geocodeBatch(["ASDFGH", "asdfgh"]), [null, tower])
assert.equal(await custom.geocode("asdfgh", { countries: ["US"] }), null)
console.log("SDK checks passed")
