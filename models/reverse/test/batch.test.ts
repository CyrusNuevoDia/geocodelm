import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { connectReverse } from "../../../packages/reverse/src/reverse.ts"
import type { open } from "../src/index.ts"

type ReverseMap = Awaited<ReturnType<typeof open>>
type Point = { lat: number; lng: number }
const dev: Point[] = readFileSync(new URL("../../../datasets/reverse/dev.jsonl", import.meta.url), "utf8")
  .trimEnd().split("\n").map((line) => JSON.parse(line))
assert.equal(dev.length, 4000)
const paris = { lat: 48.8584, lng: 2.2945 }
const sea = { lat: 0, lng: -140 }
const moyynkum = { lat: 44.42035, lng: 73.26939 }
const moyynkumIndex = dev.findIndex(p => p.lat === moyynkum.lat && p.lng === moyynkum.lng)
assert.ok(moyynkumIndex >= 0)
const points = [...dev, paris, sea, { lat: 0, lng: 0 }, { lat: -24.7, lng: 132.1 }, { lat: 51.4, lng: 103.7 }]
for (const lat of [-90, -89.999, -16.8, 66, 68, 71, 89.999, 90])
  for (const lng of [-180, -179.99, 179.99, 180]) points.push({ lat, lng })
const lats = Float64Array.from(points, p => p.lat)
const lngs = Float64Array.from(points, p => p.lng)

const radians = Math.PI / 180

function linearScan(map: ReverseMap) {
  const towns = new Map<string, { id: number; lat: number; lng: number; cosLat: number }[]>()
  for (let i = 0; i < map.towns; i++) {
    const t = map.town(i)
    const lat = t.lat * radians
    if (!towns.has(t.country)) towns.set(t.country, [])
    towns.get(t.country)!.push({ id: i, lat, lng: t.lng * radians, cosLat: Math.cos(lat) })
  }
  return (lat: number, lng: number, country: string) => {
    const latitude = lat * radians
    const longitude = lng * radians
    const cosLat = Math.cos(latitude)
    let best = 30
    let id = -1
    for (const town of towns.get(country) ?? []) {
      const haversine = Math.sin((town.lat - latitude) / 2) ** 2 +
        cosLat * town.cosLat * Math.sin((town.lng - longitude) / 2) ** 2
      const distanceKm = 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, haversine)))
      if (distanceKm < best) {
        best = distanceKm
        id = town.id
      }
    }
    return id < 0 ? null : map.town(id)
  }
}

for (const size of ["5mb", "2mb"]) {
  const map: ReverseMap = await (await import(`../${size}/dist/index.js`)).open()
  const labels = map.label(lats, lngs)
  const hits = map.reverseBatch(lats, lngs)
  assert.deepEqual(hits, points.map(({ lat, lng }) => map.reverse(lat, lng)))
  assert.equal(hits[dev.length + 1], null)
  assert.throws(() => map.reverseBatch(lats, lngs.subarray(1)), TypeError)
  const api = connectReverse(async () => map)
  const results = await api.reverseGeocodeBatch(points)
  assert.deepEqual(results, await Promise.all(points.map(p => api.reverseGeocode(p.lat, p.lng))))
  const scan = linearScan(map)
  // The two packs place Moyynkum on opposite sides of the 30 km cutoff.
  const expectedTown = size === "5mb" ? "Moyynkum" : null
  assert.equal(scan(moyynkum.lat, moyynkum.lng, "KZ")?.name ?? null, expectedTown)
  assert.equal(hits[moyynkumIndex]?.country, "KZ")
  assert.equal(hits[moyynkumIndex]?.match, expectedTown ? "near" : "region")
  assert.equal(hits[moyynkumIndex]?.name, expectedTown ?? "Zhambyl")
  const rural: number[] = []
  for (const [i, hit] of hits.entries()) {
    if (labels.country[i] < 0) {
      assert.equal(hit, null)
      continue
    }
    assert.ok(hit)
    if (labels.town[i] >= 0) {
      assert.equal(hit.match, "inside")
      assert.equal(hit.name, map.town(labels.town[i]).name)
      continue
    }
    rural.push(i)
    const town = scan(lats[i], lngs[i], hit.country)
    if (town) {
      assert.equal(hit.match, "near")
      assert.deepEqual([hit.name, hit.lat, hit.lng], [town.name, town.lat, town.lng])
    } else {
      assert.equal(hit.match, "region")
      assert.equal(results[i]?.distanceKm, null)
    }
  }
  assert.ok(results.some(r => r?.match === "near" && r.distanceKm !== null && r.distanceKm > 0))
  assert.ok(results.some(r => r?.match === "region"))
  assert.equal(results[dev.length]?.name, "Paris")
  assert.equal(results[dev.length]?.distanceKm, 3.55)
  for (const [language, country] of Object.entries({ en: "France", fr: "France", es: "Francia", ja: "フランス", "bad_locale": "FR", zz: "FR" })) {
    const result = await api.reverseGeocode(paris.lat, paris.lng, { language })
    assert.equal(result?.formatted, `Paris, Île-de-France, ${country}`)
  }

  const sample = rural.slice(0, 500)
  assert.equal(sample.length, 500)
  const queries = sample.map(i => points[i])
  const start = performance.now()
  const legacy = sample.map(i => scan(lats[i], lngs[i], hits[i]!.country))
  const elapsed = performance.now() - start
  const times = []
  for (let run = 0; run < 7; run++) {
    const before = performance.now()
    const batch = await api.reverseGeocodeBatch(queries)
    times.push(performance.now() - before)
    assert.deepEqual(batch.map(r => r?.match === "near" ? r.name : null), legacy.map(t => t?.name ?? null))
  }
  const ms = times.sort((a, b) => a - b)[3]
  console.log(`${size}: ${points.length} identical, ${rural.length} linear fallbacks checked. 500 rural: ${elapsed.toFixed(2)} ms linear, ${ms.toFixed(2)} ms median batch, ${(elapsed / ms).toFixed(1)}x`)
  assert.ok(ms < 50 && elapsed / ms >= 10)
}

const fixture = {
  reverse(lat: number, lng: number) {
    return { lat, lng, name: "London", region: "London", country: "GB", match: "inside" as const }
  },
  reverseBatch(lats: Float64Array, lngs: Float64Array) {
    return Array.from(lats, (lat, i) => this.reverse(lat, lngs[i]))
  },
}
let opens = 0
const pending = Promise.withResolvers<typeof fixture>()
const api = connectReverse(() => { opens++; return pending.promise })
const abort = new AbortController()
const options = { signal: abort.signal }
const cancelled = api.reverseGeocodeBatch([paris], options)
const ready = api.preload()
abort.abort("cancel")
await assert.rejects(cancelled, { name: "AbortError" })
await assert.rejects(api.reverseGeocode(1, 2, options), { name: "AbortError" })
pending.resolve(fixture)
await ready
assert.equal((await api.reverseGeocode(1, 2))?.formatted, "London, United Kingdom")
assert.equal(opens, 1)
for (const p of [{ lat: 91, lng: 1 }, { lat: NaN, lng: 0 }, { lat: 0, lng: -181 }, { lat: 1, lng: Infinity }])
  await assert.rejects(api.reverseGeocodeBatch([paris, p]), TypeError)
assert.deepEqual(await api.reverseGeocodeBatch([]), [])

for (const [lat, lng] of [[0, 0], [-90, -180], [48.858449, 2.294549]]) {
  const centre = connectReverse(async () => ({ ...fixture, reverse: () => fixture.reverse(lat, lng) }))
  const result = await centre.reverseGeocode(48.85836, 2.29446)
  assert.equal(result?.distanceKm, lat <= 0 ? null : 0.01)
  assert.deepEqual([result?.lat, result?.lng], [48.8584, 2.2945])
}
const landmark = { name: "Tower", kind: "sight" as const, ...paris, distanceKm: 0 }
const calls: unknown[] = []
const hooked = connectReverse(async () => fixture, {
  async landmarks(...args) {
    calls.push(args)
    return args[3].mode === "loaded" ? undefined : [landmark]
  },
})
await hooked.reverseGeocode(1, 2)
assert.equal((await hooked.reverseGeocode(1, 2, { landmarks: "loaded" }))?.landmarks, undefined)
const [result] = await hooked.reverseGeocodeBatch([paris], { landmarks: "load", radiusMeters: 500, landmarkLimit: 1 })
assert.deepEqual(result?.landmarks, [landmark])
assert.deepEqual(calls, [
  ["GB", 1, 2, { mode: "loaded", radiusMeters: 2000, limit: 3 }],
  ["GB", paris.lat, paris.lng, { mode: "load", radiusMeters: 500, limit: 1 }],
])
console.log("Controller checks passed")
