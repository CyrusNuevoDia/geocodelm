import assert from "node:assert/strict"
import type { open } from "../../../models/reverse/src/index.ts"
import { connectReverse } from "../src/reverse.ts"
import { timezoneOf } from "../../core/src/timezone.ts"

const coast: [number, number, string][] = [
  [-27.07, 153.21, "AU"], [56.814, -132.95, "US"], [56.814, -133.02, "US"],
]
const sites: [number, number, string | null][] = [
  [-16.8, 179.99, "FJ"], [-16.8, -179.99, "FJ"], [-18.1416, 178.4419, "FJ"], // Taveuni, Suva
  [51.88, -176.65, "US"], [58.3019, -134.4197, "US"], [61.2181, -149.9003, "US"], // three Alaska zones
  [64.733, 177.517, "RU"], [-43.95, -176.55, "NZ"], // Anadyr, Chatham Islands
  [35.635, 139.79, "JP"], [35.5, 139.85, null], [50.3, -1.2, null], // Tokyo waterfront, bay, English Channel
  [37.8199, -122.4783, "US"], [0, -140, null], [48.8584, 2.2945, "FR"],
  [69.1828, 30.5546, "RU"], [66.586, -178.9467, "RU"], [64.6777, 178.1274, "RU"],
  ...coast,
]
for (const lng of [-180, 180]) {
  // Both edges clip the coastline. Just north of Taveuni the seam is open water.
  sites.push([-16.7, lng, null], [-16.9, lng, "FJ"], [-16.99, lng, "FJ"], [65.1, lng, "RU"], [0, lng, null])
  for (const lat of [-90, 90]) sites.push([lat, lng, null])
}
sites.push([90, 0, null], [-90, 0, null], [71.59, 179.99999999, null], [65.1, 179.99999999, "RU"])
const points = sites.map(([lat, lng]) => ({ lat, lng }))
const lats = Float64Array.from(points, p => p.lat)
const lngs = Float64Array.from(points, p => p.lng)
const packed = new Float64Array(points.flatMap(({ lat, lng }) => [lat, lng]))

for (const size of ["5mb", "2mb"]) {
  const map: Awaited<ReturnType<typeof open>> = await (await import(`../../../models/reverse/${size}/dist/index.js`)).open()
  const { reverseGeocode, reverseGeocodeBatch } = connectReverse(async () => map)
  const hits = map.reverseBatch(lats, lngs)
  assert.deepEqual(hits, points.map(p => map.reverse(p.lat, p.lng)))
  for (const [i, [lat, lng, country]] of sites.entries()) {
    assert.equal(hits[i]?.country ?? null, country, `${size} at ${lat}, ${lng}`)
  }
  // A distant municipal centre and a region-only hit both have a local
  // settlement. Farther out in the same Alaskan region there is no centre.
  const [beach, harbour, channel] = await reverseGeocodeBatch(coast.map(([lat, lng]) => ({ lat, lng })))
  assert.equal(beach?.formatted, "Woorim, Queensland, Australia")
  assert.equal(beach.match, "near")
  assert.equal(beach.distanceKm, 0.6)
  assert.equal(harbour?.name, "Petersburg")
  assert.equal(harbour.match, "near")
  assert.equal(harbour.distanceKm, 0.38)
  assert.equal(channel?.match, "region")
  assert.equal(channel.distanceKm, null)
  // At high latitudes a planar approximation can swap towns or cross the 30 km cutoff.
  if (size === "5mb") {
    const near = await reverseGeocode(69.1828, 30.5546)
    assert.equal(near?.name, "Nikel")
    assert.equal(near.distanceKm, 28.52)
    assert.equal(map.reverse(66.586, -178.9467)?.match, "region")
  } else {
    assert.equal(map.reverse(64.6777, 178.1274)?.name, "Anadyr")
  }

  for (const [language, france] of [["en", "France"], ["fr", "France"], ["ja", "フランス"]]) {
    const options = { language }
    const scalar = await Promise.all(points.map(p => reverseGeocode(p.lat, p.lng, options)))
    assert.equal((await reverseGeocode(48.8584, 2.2945, options))?.formatted, `Paris, Île-de-France, ${france}`)
    if (language === "fr") assert.match((await reverseGeocode(37.8199, -122.4783, options))!.formatted, /États-Unis$/)
    for (const [i, hit] of scalar.entries()) {
      if (hit) assert.equal(hit.timezone, timezoneOf(hit.country, lats[i], lngs[i], hit.region))
    }
    assert.deepEqual(await reverseGeocodeBatch(points, options), scalar)
    assert.deepEqual(await reverseGeocodeBatch({ lats, lngs }, options), scalar)
    assert.deepEqual(await reverseGeocodeBatch(packed, options), scalar)
  }
  const repeats = await reverseGeocodeBatch(new Float64Array([48.8584, 2.2945, 48.8584, 2.2945, 48.86, 2.29]))
  assert.notEqual(repeats[0], repeats[1])
  assert.notEqual(repeats[0]?.distanceKm, repeats[2]?.distanceKm)
  const floats = Float32Array.from(packed)
  const columns = { lats: Float32Array.from(lats), lngs: Float32Array.from(lngs) }
  const rounded = await Promise.all(points.map((_, i) => reverseGeocode(floats[2 * i], floats[2 * i + 1])))
  assert.deepEqual(await reverseGeocodeBatch(columns), rounded)
  assert.deepEqual(await reverseGeocodeBatch(floats), rounded)
  assert.deepEqual(await reverseGeocodeBatch({ lats: [...columns.lats], lngs: [...columns.lngs] }), rounded)
  console.log(`${size}: ${sites.length} sites, scalar and batch parity in en/fr/ja, Float32 and Float64 passed`)
}

const { reverseGeocodeBatch } = connectReverse(async () => {
  throw new Error("Invalid, empty and cancelled batches must not load a map")
})
for (const [lat, lng] of [[NaN, 0], [91, 0], [0, -181], [0, Infinity]]) {
  await assert.rejects(reverseGeocodeBatch([{ lat, lng }]), TypeError)
  await assert.rejects(reverseGeocodeBatch({ lats: [lat], lngs: [lng] }), TypeError)
  await assert.rejects(reverseGeocodeBatch(new Float64Array([lat, lng])), TypeError)
}
await assert.rejects(reverseGeocodeBatch(new Float32Array(3)), TypeError)
await assert.rejects(reverseGeocodeBatch({ lats, lngs: [] }), TypeError)
assert.deepEqual(await reverseGeocodeBatch(new Float64Array()), [])
assert.deepEqual(await reverseGeocodeBatch({ lats: [], lngs: [] }), [])
await assert.rejects(reverseGeocodeBatch(packed, { signal: AbortSignal.abort() }), { name: "AbortError" })

const real: { open: typeof open } = await import(new URL("../../../models/reverse/5mb/dist/index.js", import.meta.url).href)
const api = connectReverse(real.open, {
  async landmarks(country, lat, lng, options) {
    assert.equal(country, "FR")
    assert.deepEqual(options, { mode: "load", radiusMeters: 100, limit: 1 })
    return [{ name: "Tower", kind: "sight", lat, lng, distanceKm: 0 }]
  },
})
const controller = new AbortController()
const pending = api.reverseGeocodeBatch({ lats, lngs }, { signal: controller.signal })
controller.abort()
await assert.rejects(pending, { name: "AbortError" })
const [ocean, paris] = await api.reverseGeocodeBatch(new Float64Array([0, -140, 48.8584, 2.2945]), {
  landmarks: "load", radiusMeters: 100, landmarkLimit: 1,
})
assert.equal(ocean, null)
assert.deepEqual(paris?.landmarks, [{ name: "Tower", kind: "sight", lat: 48.8584, lng: 2.2945, distanceKm: 0 }])
console.log("Validation, cancellation, shared loading and landmarks passed")
