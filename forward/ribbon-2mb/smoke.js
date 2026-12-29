// Run with node --experimental-vm-modules smoke.js
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { Worker } from "node:worker_threads"
import { createContext, SourceTextModule } from "node:vm"
import { open, create } from "./dist/index.js"
import { cases } from "./queries.js"
const geo = await open()
for (const [query, name, exact] of [
  ["London", "London", true],
  ["Londno", "London", false],
  ["Amstrdm", "Amsterdam", false],
]) {
  const hit = geo.inspect(query)
  assert.deepEqual([hit?.name, hit?.exact], [name, exact], query)
}
const results = cases.map((x) => geo.forward(x))
for (const [i, hit] of results.entries()) {
  if (i < 5) assert.equal(hit, null)
  if (hit) {
    assert.deepEqual(Object.keys(hit).sort(), ["confidence", "country", "lat", "lng", "name", "region"])
    assert.match(hit.country, /^[A-Z]{2}$/)
    assert.equal(typeof hit.name, "string")
    assert.ok(hit.name.length)
    assert.ok(typeof hit.region === "string")
    assert.ok(Math.abs(hit.lat) <= 90 && Math.abs(hit.lng) <= 180)
    assert.ok(hit.confidence >= 0 && hit.confidence <= 1)
  }
  assert.deepEqual(geo.forward(cases[i]), hit)
}
for (
  const [i, cc] of [
    [5, "US"],
    [6, "BR"],
    [7, "DE"],
    [8, "US"],
    [9, "JP"],
    [10, "JP"],
    [11, "RU"],
    [12, "CA"],
    [13, "US"],
    [14, "DE"],
  ]
) {
  assert.equal(results[i]?.country, cc, cases[i])
}
for (
  const [q, country, lat, lng] of [
    ["New Yrok", "US", 40.71, -74],
    ["JFK", "US", 40.64, -73.78],
    ["Heathrow Airport", "GB", 51.47, -.45],
    ["Mumbai 400001", "IN", 19.07, 72.88],
    ["Roma", "IT", 41.9, 12.48],
    ["SF", "US", 37.77, -122.42],
    ["Paris, TX", "US", 33.66, -95.55],
    ["SW1A 1AA", "GB", 51.5, -.13],
    ["90210", "US", 34.09, -118.41],
    ["Eiffel Tower", "FR", 48.858, 2.294],
    ["北京", "CN", 39.91, 116.4],
    ["서울", "KR", 37.55, 126.97],
  ]
) {
  const hit = geo.forward(q)
  assert.equal(hit?.country, country, q)
  assert.ok(Math.hypot(hit.lat - lat, hit.lng - lng) < .21, q)
  assert.ok(hit.confidence >= .2, q)
}
for (const [query, country, name, region] of [
  ["San Fransisco", "US", "San Francisco", "California"],
  ["San Francisco, United States", "US", "San Francisco", "California"],
  ["Boston, United States", "US", "Boston", "Massachusetts"],
  ["Chicago, United States", "US", "Chicago", "Illinois"],
  ["Barth Airport", "DE", "Barth Airport", "Mecklenburg-Vorpommern"],
  ["Tokyo", "JP", "Tokyo", "Tokyo"],
  ["Paris", "FR", "Paris", "Île-de-France"],
  ["UK", "GB", "United Kingdom", ""],
  ["SW1A 1AA", "GB", "SW1A 1AA", ""],
  ["Mt Fuji", "JP", "Mount Fuji", ""],
]) {
  const hit = geo.forward(query)
  assert.deepEqual([hit?.country, hit?.name, hit?.region], [country, name, region], query)
}
for (const query of ["Ulm", "Ely", "Lima", "York", "تهران، ایران"]) {
  assert.ok(geo.forward(query)?.confidence >= .2, query)
}
for (const q of [null, 17, {}, "x ".repeat(60)]) assert.equal(geo.forward(q), null)
for (const q of ["unknown", "test", "no address", "hello world", "2025-11-30"]) {
  assert.ok((geo.forward(q)?.confidence ?? 0) < .2, q)
}
const source = readFileSync("dist/index.js", "utf8"),
  binary = readFileSync("dist/model.bin")
const entries = [["model.bin", new Uint8Array(binary).buffer]]
const fromBytes = await create(Object.fromEntries(entries))
assert.deepEqual(cases.map((q) => fromBytes.forward(q)), results)
await assert.rejects(create({ "model.bin": new ArrayBuffer(64) }))
let requests = 0
const context = createContext({
  URL,
  TextDecoder,
  fetch: async (url) => {
    assert.equal(url.href, "https://example.invalid/geocoder/model.bin")
    requests++
    return new Response(binary)
  },
})
const mod = new SourceTextModule(source, {
  context,
  initializeImportMeta(meta) {
    meta.url = "https://example.invalid/geocoder/index.js"
  },
})
await mod.link(() => assert.fail("Unexpected import"))
await mod.evaluate()
const injected = await mod.namespace.create(Object.fromEntries(entries))
assert.deepEqual(JSON.parse(JSON.stringify(cases.map((q) => injected.forward(q)))), results)
assert.equal(requests, 0)
const browser = await mod.namespace.open()
assert.equal(requests, 1)
assert.deepEqual(JSON.parse(JSON.stringify(cases.map((q) => browser.forward(q)))), results)
const worker = new Worker(
  new URL(
    "data:text/javascript," +
      encodeURIComponent(`
  import {parentPort,workerData} from 'node:worker_threads'
  const g=await (await import(workerData.url)).open()
  parentPort.postMessage(workerData.cases.map(q=>g.forward(q)))
`),
  ),
  { workerData: { url: new URL("./dist/index.js", import.meta.url).href, cases } },
)
const replies = await new Promise((resolve, reject) => {
  worker.once("message", resolve)
  worker.once("error", reject)
})
assert.deepEqual(replies, results)
console.log("Node, worker, fetch-only ESM all agree on", cases.length, "queries.")
