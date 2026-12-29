// Run with node --experimental-vm-modules smoke.js
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { Worker } from "node:worker_threads"
import { SourceTextModule, createContext } from "node:vm"
import { gzipSync } from "node:zlib"
import { open } from "./dist/index.js"
const geo = await open()
const cases = [
  "",
  "   ",
  "🚲",
  "123!",
  "a".repeat(2048),
  "New York, NY",
  "São Paulo, Brazil",
  "München",
  "Paris, TX",
  "Tokyo",
  "東京",
  "Москва",
  "123 Main Street, Toronto, Canada",
  "St. Louis, MO",
  "Berlin, Germany",
  "☃️ 中华人民共和国",
  "unknown",
  "qwerty",
  "London, UK",
  "北海道札幌市中央区北３条西６丁目",
  "广东省深圳市南山区科技园",
  "Golden Gate Bridge",
  "10 Downing Street, SW1A 2AA",
  "New Yrok",
  "Paris, France",
  "02139, USA",
  "Eiffel Tower",
  "São Paulo, Brasil",
  "10 Rue de la Paix, 75002 Paris",
  "1 Macquarie St, Sydney NSW 2000",
  "New York",
  "Asunción",
  "Cali",
  "Washington",
  "221B Baker Street",
  "23 Market St Aspen",
  "Petaling Jaya, MY",
  "London, ON",
  "10004 Peachtree Rd, Atlanta",
  "75002 Paris",
  "SEA",
  "FLL",
  "New York (JFK)",
  "Empire State Building NYC",
  "Baker Street London",
  "SF",
  "Aarau, AG",
  "St. John's, AG",
  "Pago Pago, AS",
  "Northwind Ltd, 10 High Street, Oxford, UK",
  "900 Main Street, 東京",
  "テキサス",
]
const results = cases.map((x) => geo.forward(x))
for (const [i, hit] of results.entries()) {
  if (i < 5) assert.equal(hit, null)
  if (hit) {
    assert.ok(Math.abs(hit.lat) <= 90 && Math.abs(hit.lng) <= 180)
    assert.ok(hit.confidence >= 0 && hit.confidence <= 1)
  }
  assert.deepEqual(geo.forward(cases[i]), hit)
}
for (const [i, cc] of [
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
])
  assert.equal(results[i]?.country, cc, cases[i])
const source = readFileSync("dist/index.js", "utf8"),
  binary = readFileSync("dist/model.bin")
const gzip = (data) => gzipSync(data, { level: 9 }).length
const combined = gzip(Buffer.concat([Buffer.from(source), binary]))
const summed = gzip(source) + gzip(binary)
console.log(`Forward dist gzip-9 B: combined=${combined} summed=${summed}`)
assert.ok(Math.max(combined, summed) <= 9_400_000)
const direct = await open(new Uint8Array(binary.buffer, binary.byteOffset, binary.length))
for (const [q, y, x] of [
  [7, 48.14, 11.58],
  [8, 33.66, -95.55],
  [19, 43.06, 141.35],
  [20, 22.54, 114.06],
  [21, 37.82, -122.48],
  [22, 51.5, -0.13],
  [23, 40.71, -74],
  [24, 48.86, 2.35],
  [25, 42.36, -71.1],
  [26, 48.86, 2.29],
  [27, -23.55, -46.63],
  [28, 48.87, 2.33],
  [29, -33.86, 151.21],
  [30, 40.71, -74],
  [31, -25.28, -57.66],
  [32, 3.44, -76.53],
  [33, 38.9, -77.03],
  [34, 51.52, -0.16],
  [35, 39.19, -106.82],
  [36, 3.11, 101.61],
  [37, 42.98, -81.25],
  [38, 33.75, -84.39],
  [39, 48.87, 2.34],
  [40, 47.45, -122.31],
  [41, 26.07, -80.15],
  [42, 40.64, -73.78],
  [43, 40.75, -73.99],
  [44, 51.52, -0.16],
  [45, 37.78, -122.42],
  [46, 47.39, 8.05],
  [47, 17.12, -61.85],
  [48, -14.28, -170.7],
  [49, 51.75, -1.25],
  [50, 35.69, 139.69],
  [51, 31, -100],
]) {
  const a = results[q]
  assert.ok(a && Math.hypot(a.lat - y, (a.lng - x) * Math.cos((y * Math.PI) / 180)) < 0.225, cases[q])
  assert.deepEqual(direct.forward(cases[q]), a)
}
for (const q of [undefined, null, {}, 42, "word ".repeat(49)]) assert.equal(geo.forward(q), null)
const context = createContext({ URL, TextDecoder })
const mod = new SourceTextModule(source, { context })
await mod.link(() => assert.fail("Unexpected import"))
await mod.evaluate()
assert.throws(() => mod.namespace.create({ "model.bin": binary.subarray(0, -1) }), /model.bin/)
for (const q of [
  "123 Main Street", "home", "test", "12345", "unknown",
  "Northwind Ltd", "Paris Financial Advisors", "Invoice #89112", "Distributed - North America",
])
  assert.ok((geo.forward(q)?.confidence ?? 0) < 0.2, q)
for (const q of cases.slice(30)) assert.ok(geo.forward(q)?.confidence >= 0.2, q)
const offline = mod.namespace.create({ "model.bin": binary })
assert.deepEqual(JSON.parse(JSON.stringify(cases.map((q) => offline.forward(q)))), results)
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
console.log("Node, worker, offline ESM all agree on", cases.length, "queries.")
