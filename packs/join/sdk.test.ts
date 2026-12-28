// node packs/join/sdk.test.ts — exercise only the published entry point and its assets.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { brotliDecompressSync } from "node:zlib"
import {
  candidates, createGeocoder, geocode, geocodeBatch, preload, reverseGeocode, reverseGeocodeBatch, suggest,
  type CandidateOptions, type GeocoderConfig, type SuggestOptions,
} from "./dist/index.js"

const eiffel = { lat: 48.8584, lng: 2.2945 }
const maine = { lat: 43.66, lng: -70.25 }
const acrossPacific = [170, -50, -170, 0] as const
const asset = (name: string) => readFile(new URL(`./dist/${name}`, import.meta.url))
const manifest = JSON.parse((await asset("manifest.json")).toString())
assert.ok(manifest.files.suggest.br <= 350_000)

// Simulate a CDN that has already decoded Content-Encoding. Use the real bytes for every engine.
function cdn(beforeRead?: (name: string) => Promise<void>) {
  const paths: string[] = []
  const baseUrl = "https://assets.example.test/sdk"
  const config: GeocoderConfig = {
    baseUrl, transport: "http",
    async fetch(input) {
      const url = input instanceof Request ? input.url : String(input)
      assert.ok(url.startsWith(baseUrl + "/"), url)
      const path = url.slice(baseUrl.length + 1)
      paths.push(path)
      await beforeRead?.(path)
      if (path.startsWith("wasm/")) return new Response(Uint8Array.from(await asset("files/" + path)))
      assert.match(path, /^[\w.-]+\.bin$/)
      return new Response(Uint8Array.from(brotliDecompressSync(await asset("files/br/" + path))))
    },
  }
  return { config, paths }
}

const tower = await geocode("Eiffel Tower", { near: eiffel, language: "es" })
assert.ok(tower)
assert.deepEqual([tower.name, tower.country, tower.kind], ["Eiffel Tower", "FR", "sight"])
assert.equal(tower.formatted, "Eiffel Tower, Île-de-France, Francia")
assert.equal(tower.distanceKm, 0.06)
assert.ok(tower.id && tower.confidence >= 0.2 && tower.confidence <= 1)
const [west, south, east, north] = tower.viewport
assert.ok(west < tower.lng && tower.lng < east && south < tower.lat && tower.lat < north)
assert.equal((await geocode("Eiffel Tower"))?.id, tower.id)
const statue = await geocode("Statue of Liberty")
assert.ok(statue && statue.kind === "sight" && statue.country === "US" && statue.name === "Statue of Liberty")
assert.equal((await geocode("1600 Pennsylvania Ave NW, Washington DC 20500"))?.region, "District of Columbia")
assert.equal((await geocode("Germany"))?.kind, "country")
assert.equal((await geocode("California"))?.kind, "area")
assert.equal((await geocode("Portland", { country: "us", near: maine }))?.region, "Maine")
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

for (const text of ["Audi 80331", "Password 90210", "Client 75008", "asdfgh", "241105", "1024 MB"])
  assert.equal(await geocode(text), null, text)
for (const [text, country] of [["Audi 80331", "DE"], ["Password 90210", "US"], ["Client 75008", "FR"], ["asdfgh", "DE"]])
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
await assert.rejects(geocodeBatch(["Paris"], { concurrency: 0 }), TypeError)

const louvre = await candidates("Louvre", { country: "FR", kinds: ["sight"], limit: 2 })
assert.equal(louvre.length, 2)
assert.notEqual(louvre[0].id, louvre[1].id)
assert.ok(louvre.every(h => h.kind === "sight" && Math.abs(h.lat - 48.86) < 0.05 && Math.abs(h.lng - 2.34) < 0.05))
const springfields = await candidates("Springfield", { country: "US", limit: 20 })
assert.equal(springfields.length, 20)
assert.equal(new Set(springfields.map(h => h.id)).size, 20)
const confident = await candidates("Springfield", { country: "US", minConfidence: 0.7, limit: 12 })
assert.ok(confident.length > 0 && confident.length < 12 && confident.every(h => h.confidence >= 0.7))
const oregon = await candidates("Springfield", { country: "US", bbox: [-124, 43, -122, 45], limit: 1 })
assert.equal(oregon[0]?.region, "Oregon")

const batch = await geocodeBatch(["Berlin", "asdfgh", { text: "75008", options: { country: "FR" } }, "Berlin"], { concurrency: 2 })
assert.deepEqual(batch.map(h => h?.country ?? null), ["DE", null, "FR", "DE"])
assert.equal(batch[2]?.postcode, "75008")
assert.deepEqual(await geocodeBatch([]), [])
await preload({ reverse: true, suggest: true })
assert.equal((await suggest("Eiff", { kinds: ["sight"] }))[0]?.name, "Eiffel Tower")
const nearby = await reverseGeocode(eiffel.lat, eiffel.lng, { landmarks: "load", radiusMeters: 200, landmarkLimit: 1 })
assert.equal(nearby?.formatted, "Paris, Île-de-France, France")
assert.equal(nearby.distanceKm, 3.55)
assert.deepEqual(nearby.landmarks?.map(h => h.name), ["Eiffel Tower"])
const reverse = await reverseGeocodeBatch([{ lat: 70, lng: -108 }, { lat: 0, lng: -140 }, eiffel])
assert.deepEqual(reverse.map(h => h?.name ?? null), ["Nunavut", null, "Paris"])
assert.equal(reverse[0]?.distanceKm, null)
assert.equal(reverse[1], null)

async function autocomplete() {
  const { config, paths } = cdn()
  const sdk = createGeocoder(config)
  const worldwide = [["San Fr", "San Francisco"], ["Tok", "Tokyo"], ["Par", "Paris"], ["Beij", "Beijing"], ["Eiff", "Eiffel Tower"]]
  for (const [prefix, expected] of worldwide) {
    const results = await sdk.suggest(prefix)
    assert.ok(results.some(h => h.name === expected), prefix)
    assert.equal(new Set(results.map(h => h.id)).size, results.length, prefix)
    assert.ok(results.length <= 5 && results.every(h => h.matchedBy === "global" && Number.isFinite(h.score)))
  }
  const pacific = await sdk.suggest("Auck", { countries: ["NZ", "AU", "FJ", "US"], bbox: acrossPacific, kinds: ["town"] })
  assert.equal(pacific[0]?.name, "Auckland")
  assert.ok(pacific.every(h => h.kind === "town" && (h.lng >= 170 || h.lng <= -170)))
  assert.deepEqual(paths, ["suggest.bin"])
  for (const [prefix, country] of [["941", "US"], ["021", "US"], ["SW1A", "GB"]]) {
    const results = await sdk.suggest(prefix, { country, kinds: ["postcode"], limit: 3 })
    assert.ok(results.length && results.length <= 3, prefix)
    if (prefix === "021") assert.equal(new Set(results.map((h) => h.postcode)).size, 3)
    assert.ok(results.every(h => h.country === country && h.kind === "postcode" && h.postcode?.startsWith(prefix) && h.matchedBy === "pack"))
  }
  for (const [prefix, country, pattern] of [["東京", "JP", /^Tokyo/], ["渋谷", "JP", /^Shibuya/], ["München", "DE", /^(München|Munich)$/]] as const)
    assert.ok((await sdk.suggest(prefix, { country })).some(h => h.country === country && pattern.test(h.name)), prefix)
  const scoped = await sdk.suggest("Port", { countries: ["US", "CA"], bbox: [-71, 43, -70, 44], kinds: ["town"], limit: 1, near: maine })
  assert.equal(scoped[0]?.region, "Maine")
  assert.ok(scoped[0].distanceKm! < 2)
  const before = paths.length
  assert.ok((await sdk.suggest("941")).some(h => h.kind === "postcode" && h.country === "US"))
  assert.equal(paths.length, before)
  assert.ok((await sdk.suggest("Louv", { country: "FR", kinds: ["sight"] })).some(h => h.name === "Louvre Museum"))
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

async function persistence() {
  const { config, paths } = cdn()
  const original = Object.getOwnPropertyDescriptor(globalThis, "caches")
  const bucket = "geocodelm:" + manifest.buildId
  const entries = new Map<string, Response>()
  const storage = {
    async open(name: string) {
      assert.equal(name, bucket)
      return {
        async match(key: string) { return entries.get(String(key))?.clone() },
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
    await persistent().preload({ suggest: true })
    assert.ok(entries.has(config.baseUrl + "/suggest.bin"))
    const another = persistent()
    await another.suggest("Par")
    assert.deepEqual(paths, ["suggest.bin"])
    await another.clearCache()
    assert.equal(entries.size, 0)
    await another.suggest("Par")
    assert.equal(paths.length, 2)
    Object.defineProperty(globalThis, "caches", { get() { throw new Error("Private browsing") }, configurable: true })
    assert.ok((await persistent().suggest("Par")).some(h => h.name === "Paris"))
  } finally {
    if (original) Object.defineProperty(globalThis, "caches", original)
    else Reflect.deleteProperty(globalThis, "caches")
  }
}

await autocomplete()
await lifecycle()
await persistence()
const { config, paths } = cdn()
assert.equal(await createGeocoder({ ...config, fallback: "none" }).geocode("asdfgh"), null)
assert.ok(!paths.some(p => p.startsWith("world-")))
const custom = createGeocoder({ fallback: async text => text === "asdfgh" ? tower : null })
assert.deepEqual(await custom.geocode("asdfgh"), tower)
assert.equal(await custom.geocode("asdfgh", { countries: ["US"] }), null)
console.log("SDK checks passed")
