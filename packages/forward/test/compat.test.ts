// node packages/forward/test/compat.test.ts
import assert from "node:assert/strict"
import { createGeocoder } from "../../../dist/index.js"
import { createGoogleCompat, createMapboxCompat, needsRooftop } from "../src/adapters/compat.ts"

const sdk = createGeocoder()

// --- Google Geocoding compatibility shim ---
const google = createGoogleCompat(sdk)

const sfGoogle = await google.geocode({ address: "San Fransisco CA" })
assert.equal(sfGoogle.status, "OK")
assert.ok(sfGoogle.results.length >= 1)
const sfG = sfGoogle.results[0]
assert.ok(sfG.place_id)
assert.equal(sfG.formatted_address, "San Francisco, California, United States")
assert.ok(Math.abs(sfG.geometry.location.lat - 37.77) < 0.1)
assert.ok(Math.abs(sfG.geometry.location.lng - -122.42) < 0.1)
assert.equal(sfG.geometry.location_type, "APPROXIMATE")
assert.notEqual(sfG.geometry.location_type as string, "ROOFTOP")
assert.ok(sfG.geometry.viewport.northeast.lat > sfG.geometry.viewport.southwest.lat)
assert.ok(sfG.geometry.viewport.northeast.lng > sfG.geometry.viewport.southwest.lng)
assert.deepEqual(sfG.types, ["locality", "political"])
assert.ok(sfG.address_components.some(c => c.types.includes("locality") && c.long_name === "San Francisco"))
assert.ok(sfG.address_components.some(c => c.types.includes("administrative_area_level_1") && c.long_name === "California"))
assert.ok(sfG.address_components.some(c => c.types.includes("country") && c.short_name === "US" && c.long_name === "United States"))

// Sight uses GEOMETRIC_CENTER, never ROOFTOP.
const towerGoogle = await google.geocode({ address: "Eiffel Tower" })
assert.equal(towerGoogle.status, "OK")
assert.equal(towerGoogle.results[0].geometry.location_type, "GEOMETRIC_CENTER")
assert.ok(towerGoogle.results[0].types.includes("point_of_interest"))
assert.ok(towerGoogle.results.every(r => (r.geometry.location_type as string) !== "ROOFTOP"))

// Country restriction + postcode + language + bounds (both literal formats).
const postcodeGoogle = await google.geocode({
  address: "75008",
  componentRestrictions: { country: "FR" },
  language: "es",
})
assert.equal(postcodeGoogle.status, "OK")
assert.equal(postcodeGoogle.results[0].geometry.location_type, "APPROXIMATE")
assert.ok(postcodeGoogle.results[0].address_components.some(c => c.types.includes("postal_code") && c.short_name === "75008"))
assert.ok(postcodeGoogle.results[0].address_components.some(c => c.types.includes("country") && c.short_name === "FR" && c.long_name === "Francia"))

const springfieldBounds1 = await google.geocode({
  address: "Springfield",
  componentRestrictions: { country: "US" },
  bounds: { north: 40.2, south: 39.4, east: -89.2, west: -90.0 },
})
assert.equal(springfieldBounds1.status, "OK")
assert.equal(springfieldBounds1.results[0].formatted_address, "Springfield, Illinois, United States")

const springfieldBounds2 = await google.geocode({
  address: "Springfield",
  componentRestrictions: { country: "US" },
  bounds: { northeast: { lat: 42.5, lng: -72.0 }, southwest: { lat: 41.8, lng: -73.0 } },
})
assert.equal(springfieldBounds2.status, "OK")
assert.equal(springfieldBounds2.results[0].formatted_address, "Springfield, Massachusetts, United States")

// Reverse geocoding via location.
const parisGoogle = await google.geocode({ location: { lat: 48.8584, lng: 2.2945 } })
assert.equal(parisGoogle.status, "OK")
assert.equal(parisGoogle.results.length, 1)
assert.equal(parisGoogle.results[0].formatted_address, "Paris, Île-de-France, France")
assert.equal(parisGoogle.results[0].geometry.location_type, "APPROXIMATE")
assert.ok(parisGoogle.results[0].geometry.viewport.northeast.lat > parisGoogle.results[0].geometry.viewport.southwest.lat)

// Ocean and nonsense -> ZERO_RESULTS.
assert.deepEqual(await google.geocode({ location: { lat: 0, lng: 0 } }), { status: "ZERO_RESULTS", results: [] })
assert.deepEqual(await google.geocode({ address: "asdfgh" }), { status: "ZERO_RESULTS", results: [] })
assert.deepEqual(await google.geocode({}), { status: "ZERO_RESULTS", results: [] })

// --- Mapbox Geocoding v6 compatibility shim ---
const mapbox = createMapboxCompat(sdk)

const sfMapbox = await mapbox.forward("San Francisco", { country: "US", limit: 3 })
assert.equal(sfMapbox.type, "FeatureCollection")
assert.ok(sfMapbox.features.length >= 1)
const sfM = sfMapbox.features[0]
assert.equal(sfM.type, "Feature")
assert.equal(sfM.geometry.type, "Point")
assert.ok(Math.abs(sfM.geometry.coordinates[0] - -122.42) < 0.1)
assert.ok(Math.abs(sfM.geometry.coordinates[1] - 37.77) < 0.1)
assert.equal(sfM.properties.mapbox_id, sfM.id)
assert.equal(sfM.properties.feature_type, "place")
assert.equal(sfM.properties.name, "San Francisco")
assert.equal(sfM.properties.timezone, "America/Los_Angeles")
assert.equal(sfM.properties.full_address, "San Francisco, California, United States")
assert.equal(sfM.properties.coordinates.longitude, sfM.geometry.coordinates[0])
assert.equal(sfM.properties.coordinates.latitude, sfM.geometry.coordinates[1])
assert.ok(!("accuracy" in sfM.properties.coordinates))
assert.ok(sfM.properties.bbox && sfM.properties.bbox.length === 4)
assert.ok(sfM.properties.bbox[0] < sfM.properties.bbox[2] && sfM.properties.bbox[1] < sfM.properties.bbox[3])
assert.deepEqual(sfM.properties.context.country, { name: "United States", country_code: "US" })
assert.deepEqual(sfM.properties.context.region, { name: "California" })
assert.deepEqual(sfM.properties.context.place, { name: "San Francisco" })

const towerMapbox = await mapbox.forward("Eiffel Tower", { types: ["poi"] })
assert.equal(towerMapbox.features[0].properties.feature_type, "poi")
assert.ok(!("accuracy" in towerMapbox.features[0].properties.coordinates))

const springfieldMapbox = await mapbox.forward("Springfield", {
  country: ["US", "CA"],
  proximity: [-89.65, 39.78],
  bbox: [-90.5, 39.0, -89.0, 40.5],
  limit: 1,
})
assert.equal(springfieldMapbox.features.length, 1)
assert.equal(springfieldMapbox.features[0].properties.context.region?.name, "Illinois")

const michigan = { locality: "Springfield", region: "MI", country: "United States" }
const structured = await mapbox.forward(michigan)
assert.equal(structured.features[0].properties.context.region?.name, "Michigan")
assert.equal(structured.features[0].properties.timezone, "America/Detroit")
assert.equal((await google.geocode({ address: michigan })).results[0].formatted_address, "Springfield, Michigan, United States")
const conflict = { ...michigan, postcode: "94107" }
assert.deepEqual((await mapbox.forward(conflict)).features, [])
assert.equal((await google.geocode({ address: conflict })).status, "ZERO_RESULTS")

// Mapbox reverse takes (lng, lat).
const parisMapbox = await mapbox.reverse(2.2945, 48.8584)
assert.equal(parisMapbox.type, "FeatureCollection")
assert.equal(parisMapbox.features.length, 1)
assert.equal(parisMapbox.features[0].properties.name, "Paris")
assert.equal(parisMapbox.features[0].properties.timezone, "Europe/Paris")
assert.equal(parisMapbox.features[0].properties.context.country?.country_code, "FR")
assert.equal(parisMapbox.features[0].properties.context.region?.name, "Île-de-France")

// Ocean and unknown -> empty FeatureCollection.
assert.deepEqual(await mapbox.reverse(0, 0), { type: "FeatureCollection", features: [] })
assert.deepEqual(await mapbox.forward("asdfgh"), { type: "FeatureCollection", features: [] })
assert.deepEqual((await mapbox.forward("241105")).features, [])

// Default lazy module loading (no geocoder argument passed).
const defaultGoogle = createGoogleCompat()
const defaultMapbox = createMapboxCompat()
assert.equal((await defaultGoogle.geocode({ address: "Springfield, Illinois" })).status, "OK")
assert.equal((await defaultMapbox.forward("Springfield, Illinois")).features[0].properties.context.region?.name, "Illinois")

const zero = { status: "ZERO_RESULTS", results: [] }
for (const country of ["FR", undefined]) {
  assert.deepEqual(await google.geocode({ address: "Paris", componentRestrictions: { country, postalCode: "69001" } }), zero)
}
for (const address of ["94105", "San Francisco 94105", "94105 San Francisco", "San Francisco, 94105, USA",
  "San Francisco 94105-1234", { postcode: "94105", country: "US" }]) {
  assert.deepEqual(await google.geocode({ address, componentRestrictions: { postalCode: "94107" } }), zero)
}
for (const address of ["Springfield", "Springfield, IL"]) {
  const result = await google.geocode({ address, componentRestrictions: { postalCode: "62701" }, limit: 1 })
  assert.deepEqual(result.results.map(hit => hit.formatted_address), ["Springfield, Illinois, United States"])
}
const restricted = await google.geocode({ address: "Paris", componentRestrictions: { country: "FR", postalCode: "75-008" } })
assert.equal(restricted.results[0].formatted_address, "Paris, Île-de-France, France")
assert.deepEqual(await google.geocode({ address: "Carrollton", componentRestrictions: { country: "US", postalCode: "75008" } }), zero)
const biased = await google.geocode({ address: "San Francisco", bounds: { south: 48.8, north: 48.9, west: 2.2, east: 2.5 } })
assert.equal(biased.results[0].formatted_address, sfG.formatted_address)
const sanJuan = await google.geocode({ address: "San Juan", componentRestrictions: { country: "us" }, limit: 1 })
assert.ok(sanJuan.results[0].address_components.some(c => c.types.includes("country") && c.short_name === "US"))
assert.equal((await mapbox.forward("San Juan", { country: "US", limit: 1 })).features[0].properties.context.country?.country_code, "US")
assert.ok(!("accuracy" in parisMapbox.features[0].properties.coordinates))
for (const [query, kind] of [["France", "country"], ["California", "region"], ["75008", "postcode"]]) {
  const result = await mapbox.forward(query, { types: [kind], country: kind === "postcode" ? "FR" : undefined })
  assert.equal(result.features[0].properties.feature_type, kind)
  assert.ok(!("accuracy" in result.features[0].properties.coordinates))
}
console.log("Google and Mapbox v6 local forward, reverse, restrictions, bounds and precision passed")

const rooftop = "1600 Amphitheatre Pkwy, Mountain View, CA"
const local = ["San Francisco, CA", "75008", "Eiffel Tower"]
for (const text of [rooftop, "123 Broadway, New York, NY", "32 Unter den Linden, Berlin", "1600 Amphitheatre Parkway, Mountain View, CA", "10 Downing Street, London", "17 rue de la Banque, 75002 Paris", "221B Baker St.", "123 Main St Apt 5"]) {
  assert.equal(needsRooftop(text), true, text)
}
for (const text of [...local, "St. Louis 63101", "West St. Paul 55118", "Ave Maria 34142", "Dr. Phillips 32819", "St. Paul", "St. Petersburg", "Mt. Pleasant", "94107", "75002 Paris", "75002 Paris, France", "SW1A 2AA", "Studio 54", "Downing Street"]) {
  assert.equal(needsRooftop(text), false, text)
}

const googleRemote = { status: "OK", results: [{ ...sfG, geometry: { ...sfG.geometry, location_type: "ROOFTOP" } }] }
const mapboxRemote = { type: "FeatureCollection", features: [{ ...sfM, properties: {
  ...sfM.properties, feature_type: "address", coordinates: { ...sfM.properties.coordinates, accuracy: "rooftop" },
} }] }
for (const provider of ["google", "mapbox"]) {
  const requests: unknown[] = []
  const remote = provider === "google" ? googleRemote : mapboxRemote
  const hybrid = { escalate: async (request: unknown) => { requests.push(request); return remote } }
  const g = createGoogleCompat(sdk, { hybrid })
  const m = createMapboxCompat(sdk, { hybrid })
  const lookup = (text: string) => provider === "google" ? g.geocode({ address: text }) : m.forward(text)
  const stats = provider === "google" ? g.stats : m.stats
  for (const [i, text] of local.entries()) {
    const response = await lookup(text)
    const hit = "results" in response ? response.results[0].formatted_address : response.features[0].properties.full_address
    assert.match(hit, [/San Francisco/, /Paris/, /Eiffel Tower/][i])
  }
  assert.equal(requests.length, 0)
  assert.deepEqual(await lookup(rooftop), remote)
  assert.deepEqual(await lookup(rooftop), remote)
  assert.deepEqual(requests, [provider === "google" ? { address: rooftop } : { query: rooftop, options: {} }])
  assert.deepEqual(stats(), { localHits: 3, escalatedHits: 1, escalationCacheHits: 1, estimatedSavingsUSD: 0.02 })
  console.log(provider, "hybrid", stats())
}

const smart = createGoogleCompat(sdk, { hybrid: { escalate: async () => googleRemote } })
assert.deepEqual(await smart.geocode({ address: "94105", componentRestrictions: { postalCode: "94107" } }), zero)
assert.match((await smart.geocode({ address: "St. Louis 63101" })).results[0].formatted_address, /St. Louis/)
assert.deepEqual(await smart.geocode({ address: "123 Broadway, New York, NY" }), googleRemote)
assert.equal(smart.stats().escalatedHits, 1)

const neighborhood = { types: ["neighborhood"] }
for (const query of ["California", "New York"]) assert.deepEqual((await mapbox.forward(query, neighborhood)).features, [])
const neighborhoods = createMapboxCompat(sdk, { hybrid: { escalate: async request => {
  assert.deepEqual(request, { query: "New York", options: neighborhood })
  return { type: "FeatureCollection", features: [] }
} } })
await neighborhoods.forward("New York", neighborhood)
assert.equal(neighborhoods.stats().escalatedHits, 1)

const never = createGoogleCompat(sdk, { hybrid: { mode: "never", escalate: async () => assert.fail("network disabled") } })
assert.deepEqual(await never.geocode({ address: "asdfgh" }), zero)
assert.equal((await never.geocode({ address: rooftop })).results[0].geometry.location_type, "APPROXIMATE")
const onMiss = createGoogleCompat(sdk, { hybrid: { mode: "low-confidence", escalate: async () => googleRemote } })
assert.equal((await onMiss.geocode({ address: rooftop })).results[0].geometry.location_type, "APPROXIMATE")
assert.deepEqual(await onMiss.geocode({ address: "asdfgh" }), googleRemote)
assert.deepEqual(await onMiss.geocode({ location: { lat: 0, lng: 0 } }), googleRemote)

let calls = 0
const strict = createMapboxCompat(sdk, { hybrid: {
  minConfidence: 0.99, cacheEscalations: false, escalate: async () => { calls++; return mapboxRemote },
} })
for (let i = 0; i < 2; i++) assert.deepEqual(await strict.forward("75008", { country: "FR" }), mapboxRemote)
assert.deepEqual(await strict.forward("75008"), mapboxRemote)
assert.equal(calls, 3)

let attempts = 0
const retry = createGoogleCompat(sdk, { hybrid: { escalate: async () => {
  if (++attempts === 1) return { status: "OVER_QUERY_LIMIT", results: [] }
  return googleRemote
} } })
const address = { address: rooftop, language: "en" }
await assert.rejects(retry.geocode(address))
const [a, b] = await Promise.all([retry.geocode(address), retry.geocode({ language: "en", address: rooftop })])
a.results.length = 0
assert.deepEqual(b, googleRemote)
assert.deepEqual(await retry.geocode(address), googleRemote)
await retry.geocode({ ...address, language: "fr" })
assert.equal(attempts, 3)
await assert.rejects(retry.geocode({ ...address, signal: AbortSignal.abort() }), { name: "AbortError" })

// Both the first caller and a later subscriber can leave while the provider is pending.
const pending = Promise.withResolvers<typeof googleRemote>()
let sharedCalls = 0
const shared = createGoogleCompat(sdk, { hybrid: { escalate: async request => {
  assert.deepEqual(request, address)
  sharedCalls++
  return pending.promise
} } })
const first = new AbortController()
const second = new AbortController()
const leaving = [first, second].map(({ signal }) => shared.geocode({ ...address, signal }))
const remaining = shared.geocode(address)
first.abort()
second.abort()
await Promise.all(leaving.map(result => assert.rejects(result, { name: "AbortError" })))
pending.resolve(googleRemote)
assert.deepEqual(await remaining, googleRemote)
assert.deepEqual(await shared.geocode(address), googleRemote)
assert.equal(sharedCalls, 1)

const urls: URL[] = []
const transport = { apiKey: "test", cacheEscalations: false, fetch: async (input: RequestInfo | URL) => {
  const url = new URL(String(input))
  urls.push(url)
  return Response.json(url.hostname === "maps.googleapis.com" ? googleRemote : mapboxRemote)
} }
await createGoogleCompat(sdk, { hybrid: transport }).geocode({
  address: rooftop, componentRestrictions: { country: "us", postalCode: "94043" }, bounds: { north: 2, south: 1, west: 3, east: 4 },
})
assert.equal(urls[0].searchParams.get("components"), "country:US|postal_code:94043")
assert.equal(urls[0].searchParams.get("bounds"), "1,3|2,4")
assert.equal(urls[0].searchParams.get("address"), rooftop)
const api = createMapboxCompat(sdk, { hybrid: transport })
await api.forward(rooftop, { country: ["US", "CA"], types: ["address"], proximity: { longitude: -122, latitude: 37 } })
assert.equal(urls[1].pathname, "/search/geocode/v6/forward")
assert.equal(urls[1].searchParams.get("proximity"), "-122,37")
assert.equal(urls[1].searchParams.get("country"), "US,CA")
await api.reverse(0, 0)
assert.equal(urls[2].pathname, "/search/geocode/v6/reverse")
assert.equal(urls[2].searchParams.get("latitude"), "0")
const downing = { street: "10 Downing Street", city: "London", country: "GB" }
assert.equal(needsRooftop(downing), true)
assert.equal(needsRooftop({ city: "Park Lane", postcode: "75008" }), false)
await api.forward(downing)
await createGoogleCompat(sdk, { hybrid: transport }).geocode({ address: downing })
assert.equal(urls[3].searchParams.get("q"), "10 Downing Street, London, GB")
assert.equal(urls[4].searchParams.get("address"), "10 Downing Street, London, GB")
console.log("Hybrid routing, thresholds, retry, cache isolation, cancellation and provider URLs passed")
