// node packs/join/adapters/adapters.test.ts
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createGeocoder } from "../dist/index.js"
import { highlightMatch } from "../suggest-engine.ts"
import type { Suggestion } from "../types.d.ts"
import { nearbyToFeature, placesToFeatureCollection, placeToFeature } from "./geojson.ts"
import { createMapLibreGeocoder } from "./maplibre.ts"
import { createLeafletGeocoder } from "./leaflet.ts"

const sdk = createGeocoder()
const [sf] = await sdk.candidates("San Francisco")
const [suggestion] = await sdk.suggest("San Fr")
const paris = await sdk.reverseGeocode(48.8584, 2.2945, { landmarks: "load" })
assert.ok(paris)
const feature = placeToFeature(sf)
assert.deepEqual(feature.geometry, { type: "Point", coordinates: [sf.lng, sf.lat] })
assert.equal(feature.id, sf.id)
assert.deepEqual(feature.bbox, sf.viewport)
assert.notEqual(feature.bbox, sf.viewport)
assert.equal(feature.properties.confidence, sf.confidence)
const collection = placesToFeatureCollection([sf, suggestion])
assert.equal(collection.type, "FeatureCollection")
assert.deepEqual(collection.features[0], feature)
assert.equal(collection.features[1].properties.score, suggestion.score)
assert.equal(collection.features[1].properties.matchedBy, suggestion.matchedBy)
assert.ok(!("confidence" in collection.features[1].properties))
const { lng, lat, ...properties } = paris
assert.deepEqual(nearbyToFeature(paris), {
  type: "Feature", geometry: { type: "Point", coordinates: [lng, lat] }, properties,
})

const map = createMapLibreGeocoder(sdk)
const forward = await map.forwardGeocode({ query: "San Francisco" })
assert.equal(forward.type, "FeatureCollection")
assert.deepEqual(forward.features[0], {
  ...feature, center: [sf.lng, sf.lat], place_name: sf.formatted, text: "San Francisco", place_type: ["town"],
})
for (const query of ["San Fr", "Springfield"]) {
  const expected = await sdk.suggest(query)
  const { suggestions } = await map.getSuggestions({ query })
  const index = query === "Springfield" ? 1 : 0
  if (index) {
    assert.equal(expected[0].name, expected[1].name)
    assert.notEqual(expected[0].region, expected[1].region)
  }
  const hit = expected[index]
  assert.deepEqual(suggestions[index], { text: hit.formatted, placeId: hit.id })
  const { place } = await map.searchByPlaceId({ query: suggestions[index].placeId })
  assert.equal(place?.id, hit.id)
  assert.deepEqual(place?.center, [hit.lng, hit.lat])
  assert.deepEqual(place?.properties, placeToFeature(hit).properties)
}
const missouri = (await sdk.suggest("Springfield")).find(hit => hit.region === "Missouri")
assert.ok(missouri)
assert.equal((await createMapLibreGeocoder(sdk).searchByPlaceId({ query: missouri.id })).place, undefined)
assert.equal((await map.searchByPlaceId({ query: "San Francisco" })).place, undefined)
for (const query of [[2.2945, 48.8584], "48.8584, 2.2945"]) {
  assert.equal((await map.reverseGeocode({ query })).features[0].text, "Paris")
}
for (const query of [[0, 0], "bad", [0, 91]]) {
  assert.deepEqual(await map.reverseGeocode({ query }), { type: "FeatureCollection", features: [] })
}
for (const countries of ["us, ca", ["US", "CA"]]) {
  const { features } = await map.forwardGeocode({
    query: "Springfield", countries, types: "place", bbox: [-73, 41, -72, 43],
    proximity: { longitude: -72.6, latitude: 42.1 }, language: "es", limit: 1,
  })
  assert.equal(features.length, 1)
  assert.equal(features[0].place_name, "Springfield, Massachusetts, Estados Unidos")
  assert.deepEqual(features[0].place_type, ["town"])
  assert.ok(features[0].properties.distanceKm! < 2)
}
assert.deepEqual((await map.forwardGeocode({ query: "Springfield", countries: "FR", bbox: [-73, 41, -72, 43] })).features, [])
assert.deepEqual((await map.getSuggestions({ query: "San Fr", types: ["poi"], proximity: [-122.42, 37.77] })).suggestions,
  (await sdk.suggest("San Fr", { kinds: ["sight"], near: { lng: -122.42, lat: 37.77 } })).map(h => ({ text: h.formatted, placeId: h.id })))

// Fill the cache deterministically and refresh the oldest entry before eviction.
const bounded = createMapLibreGeocoder({
  ...sdk,
  async suggest(id) { return [{ ...suggestion, id }] },
})
for (let i = 0; i < 256; i++) await bounded.getSuggestions({ query: String(i) })
const lookup = async (query: string) => (await bounded.searchByPlaceId({ query })).place?.id
assert.equal(await lookup("0"), "0")
await bounded.getSuggestions({ query: "256" })
assert.equal(await lookup("1"), undefined)
assert.equal(await lookup("0"), "0")

const L = {
  latLng: (lat: number, lng: number) => ({ point: [lat, lng] }),
  latLngBounds: (sw: number[], ne: number[]) => ({ corners: [sw, ne] }),
}
const plain = createLeafletGeocoder(undefined, sdk)
const leaflet = createLeafletGeocoder(L, sdk)
const tower = { lat: 48.8584, lng: 2.2945 }
for (const [raw, wrapped, hit] of [
  [await plain.geocode("San Francisco"), await leaflet.geocode("San Francisco"), sf],
  [await plain.suggest("San Fr"), await leaflet.suggest("San Fr"), suggestion],
  [await plain.reverse(tower), await leaflet.reverse(tower, 5), paris],
] as const) {
  const { lat, lng } = hit
  const [w, s, e, n] = "viewport" in hit ? hit.viewport : [lng, lat, lng, lat]
  const corners = [[s, w], [n, e]]
  assert.equal(raw[0].name, hit.formatted)
  assert.deepEqual(raw[0].center, { lat, lng })
  assert.deepEqual(raw[0].bbox, corners)
  assert.deepEqual(wrapped[0].center, { point: [lat, lng] })
  assert.deepEqual(wrapped[0].bbox, { corners })
}
assert.deepEqual(await leaflet.reverse({ lat: 0, lng: 0 }), [])
assert.deepEqual(await plain.reverse({ lat: 0, lng: 0 }), [])

// The installed SDK can predate highlights. Supply an enriched suggestion
// at the adapter boundary and use the SDK's actual proximity and match data.
const query = "sao pau"
const [city] = await sdk.suggest(query, { near: { lat: -23.55, lng: -46.64 } })
const enriched: Suggestion = { ...city, highlights: highlightMatch(city.name, query) }
assert.equal(enriched.name, "São Paulo")
assert.ok(enriched.distanceKm !== undefined && enriched.distanceKm < 10)
const picker = { ...sdk, async suggest() { return [enriched] } }
const widget = createMapLibreGeocoder(picker)
const { suggestions } = await widget.getSuggestions({ query })
const { place } = await widget.searchByPlaceId({ query: suggestions[0].placeId })
assert.ok(place)
const [result] = await createLeafletGeocoder(L, picker).suggest(query)
for (const properties of [placeToFeature(enriched).properties, place.properties, result.properties]) {
  assert.equal(properties.timezone, "America/Sao_Paulo")
  assert.equal(properties.distanceKm, enriched.distanceKm)
  assert.deepEqual(properties.matchCode, enriched.matchCode)
  assert.ok("highlights" in properties)
  assert.deepEqual(properties.highlights, [[0, 7]])
}

const root = fileURLToPath(new URL("../", import.meta.url))
const stage = "/tmp/geocodelm-extras-test"
mkdirSync(stage)
try {
  for (const file of ["index.js", "index.d.ts", "package.json", "manifest.json", "suggest.bin", "world.js", "reverse.js"]) {
    copyFileSync(join(root, "dist", file), join(stage, file))
  }
  symlinkSync(join(root, "dist/files"), join(stage, "files"), "dir")
  const build = () => execFileSync(process.execPath, [join(root, "build/package-extras.ts"), stage])
  build()
  const manifest = () => readFileSync(join(stage, "package.json"), "utf8")
  const first = manifest()
  build()
  assert.equal(manifest(), first)
  const pkg = JSON.parse(first)
  assert.equal(pkg.license, "MIT")
  for (const peer of ["leaflet", "@maplibre/maplibre-gl-geocoder"]) {
    assert.ok(pkg.peerDependencies[peer] && pkg.peerDependenciesMeta[peer].optional)
  }
  for (const name of ["geojson", "maplibre", "leaflet"]) {
    const entry = pkg.exports["./" + name]
    assert.equal(entry.types, "./" + name + ".d.ts")
    assert.equal(entry.default, "./" + name + ".js")
    assert.doesNotMatch(readFileSync(join(stage, entry.types), "utf8"), /\.\.\/dist|\.ts"/)
    if (name !== "geojson") assert.match(readFileSync(join(stage, entry.default), "utf8"), /import\("\.\/index\.js"\)/)
  }
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict"
    const sdk = await import("geocodelm")
    const geo = await import("geocodelm/geojson")
    const map = await import("geocodelm/maplibre")
    const leaflet = await import("geocodelm/leaflet")
    await import("geocodelm/manifest.json", { with: { type: "json" } })
    assert.ok(import.meta.resolve("geocodelm/files/suggest.bin").endsWith("/files/suggest.bin"))
    const [hit] = await sdk.suggest("San Fr")
    assert.equal(geo.placeToFeature(hit).id, hit.id)
    assert.equal((await map.createMapLibreGeocoder().getSuggestions({ query: "San Fr" })).suggestions[0].placeId, hit.id)
    assert.equal((await leaflet.createLeafletGeocoder(undefined, { cache: "memory" }).suggest("San Fr"))[0].name, hit.formatted)
  `], { cwd: stage })
  if (existsSync(join(root, "cli/index.ts"))) {
    assert.equal(pkg.bin.geocodelm, "./cli.js")
    const cli = join(stage, "cli.js")
    assert.equal(statSync(cli).mode & 0o777, 0o755)
    assert.ok(pkg.files.includes("suggest.bin"))
    assert.ok(JSON.parse(execFileSync(cli, ["inspect", "--json"], { encoding: "utf8" })).suggestBytes > 0)
    assert.match(execFileSync(cli, ["suggest", "San Fr", "--json"], { encoding: "utf8" }), /San Francisco/)
    assert.match(execFileSync(cli, ["--help"], { encoding: "utf8" }), /geocodelm/)
  }
} finally {
  rmSync(stage, { recursive: true, force: true })
}
console.log("GeoJSON, MapLibre, Leaflet and package extras passed")
