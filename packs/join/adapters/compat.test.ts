// node packs/join/adapters/compat.test.ts
import assert from "node:assert/strict"
import { createGeocoder } from "../dist/index.js"
import { createGoogleCompat, createMapboxCompat, createPhotonCompat } from "./compat.ts"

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
assert.equal(sfM.properties.full_address, "San Francisco, California, United States")
assert.equal(sfM.properties.coordinates.longitude, sfM.geometry.coordinates[0])
assert.equal(sfM.properties.coordinates.latitude, sfM.geometry.coordinates[1])
assert.equal(sfM.properties.coordinates.accuracy, "approximate")
assert.equal(sfM.properties.bbox.length, 4)
assert.ok(sfM.properties.bbox[0] < sfM.properties.bbox[2] && sfM.properties.bbox[1] < sfM.properties.bbox[3])
assert.deepEqual(sfM.properties.context.country, { name: "United States", country_code: "US" })
assert.deepEqual(sfM.properties.context.region, { name: "California" })
assert.deepEqual(sfM.properties.context.place, { name: "San Francisco" })

const towerMapbox = await mapbox.forward("Eiffel Tower", { types: ["poi"] })
assert.equal(towerMapbox.features[0].properties.feature_type, "poi")
assert.equal(towerMapbox.features[0].properties.coordinates.accuracy, "point")

const springfieldMapbox = await mapbox.forward("Springfield", {
  country: ["US", "CA"],
  proximity: [-89.65, 39.78],
  bbox: [-90.5, 39.0, -89.0, 40.5],
  limit: 1,
})
assert.equal(springfieldMapbox.features.length, 1)
assert.equal(springfieldMapbox.features[0].properties.context.region?.name, "Illinois")

// Mapbox reverse takes (lng, lat).
const parisMapbox = await mapbox.reverse(2.2945, 48.8584)
assert.equal(parisMapbox.type, "FeatureCollection")
assert.equal(parisMapbox.features.length, 1)
assert.equal(parisMapbox.features[0].properties.name, "Paris")
assert.equal(parisMapbox.features[0].properties.context.country?.country_code, "FR")
assert.equal(parisMapbox.features[0].properties.context.region?.name, "Île-de-France")

// Ocean and unknown -> empty FeatureCollection.
assert.deepEqual(await mapbox.reverse(0, 0), { type: "FeatureCollection", features: [] })
assert.deepEqual(await mapbox.forward("asdfgh"), { type: "FeatureCollection", features: [] })

// --- Photon compatibility shim ---
const photon = createPhotonCompat(sdk)

const sfPhoton = await photon.search("San Francisco", { country: "US", limit: 3 })
assert.equal(sfPhoton.type, "FeatureCollection")
assert.ok(sfPhoton.features.length >= 1)
const sfP = sfPhoton.features[0]
assert.equal(sfP.geometry.type, "Point")
assert.ok(Math.abs(sfP.geometry.coordinates[0] - -122.42) < 0.1)
assert.ok(Math.abs(sfP.geometry.coordinates[1] - 37.77) < 0.1)
assert.equal(sfP.properties.osm_type, "R")
assert.equal(sfP.properties.name, "San Francisco")
assert.equal(sfP.properties.city, "San Francisco")
assert.equal(sfP.properties.state, "California")
assert.equal(sfP.properties.country, "United States")
assert.equal(sfP.properties.countrycode, "US")
assert.equal(sfP.properties.type, "city")
// Photon extent is [west, north, east, south].
assert.equal(sfP.properties.extent.length, 4)
assert.ok(sfP.properties.extent[0] < sfP.properties.extent[2])
assert.ok(sfP.properties.extent[1] > sfP.properties.extent[3])

const towerPhoton = await photon.search("Eiffel Tower", { layer: "poi" })
assert.equal(towerPhoton.features[0].properties.osm_type, "N")
assert.equal(towerPhoton.features[0].properties.type, "poi")
assert.equal(towerPhoton.features[0].properties.countrycode, "FR")

const postcodePhoton = await photon.search("75008", { country: "FR", lang: "fr" })
assert.equal(postcodePhoton.features[0].properties.postcode, "75008")
assert.equal(postcodePhoton.features[0].properties.country, "France")

const springfieldPhoton = await photon.search("Springfield", {
  country: "US",
  lat: 39.78,
  lon: -89.65,
  bbox: [-90.5, 39.0, -89.0, 40.5],
})
assert.equal(springfieldPhoton.features[0].properties.state, "Illinois")

// Photon reverse takes (lat, lon).
const parisPhoton = await photon.reverse(48.8584, 2.2945)
assert.equal(parisPhoton.features.length, 1)
assert.equal(parisPhoton.features[0].properties.name, "Paris")
assert.equal(parisPhoton.features[0].properties.city, "Paris")
assert.equal(parisPhoton.features[0].properties.state, "Île-de-France")
assert.equal(parisPhoton.features[0].properties.countrycode, "FR")

// Ocean and nonsense -> empty FeatureCollection.
assert.deepEqual(await photon.reverse(0, 0), { type: "FeatureCollection", features: [] })
assert.deepEqual(await photon.search("asdfgh"), { type: "FeatureCollection", features: [] })

// Default lazy module loading (no geocoder argument passed).
const defaultGoogle = createGoogleCompat()
const defaultMapbox = createMapboxCompat()
const defaultPhoton = createPhotonCompat()
assert.equal((await defaultGoogle.geocode({ address: "Springfield, Illinois" })).status, "OK")
assert.equal((await defaultMapbox.forward("Springfield, Illinois")).features[0].properties.context.region?.name, "Illinois")
assert.equal((await defaultPhoton.search("Springfield, Illinois")).features[0].properties.state, "Illinois")

console.log("Google, Mapbox v6 and Photon compat shims passed")
