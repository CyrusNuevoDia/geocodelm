// node evals/reverse/reverse-telemetry.ts
// Synthetic tracks, photo trips and boundary probes. Only the public reverse API is timed.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { GCProfiler } from "node:v8"
import { connectReverse } from "../../packages/reverse/src/reverse.ts"
import { timezoneOf } from "../../packages/core/src/timezone.ts"
import type { open as openMap } from "../../models/reverse/src/index.ts"

if (!global.gc) {
  const child = spawnSync(process.execPath, ["--expose-gc", import.meta.filename], { stdio: "inherit" })
  if (child.error) throw child.error
  process.exit(child.status ?? 1)
}

const bundle = new URL("../../models/reverse/5mb/dist/index.js", import.meta.url)
const { open }: { open: typeof openMap } = await import(bundle.href)

let seed = 0xdecafbad
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
type Fix = [number, number]
const points: { lat: number; lng: number }[] = []
function add(lat: number, lng: number, spread: number) {
  lat += (random() - random()) * spread
  lng += (random() - random()) * spread / Math.cos(lat * Math.PI / 180)
  points.push({ lat, lng: lng > 180 ? lng - 360 : lng < -180 ? lng + 360 : lng })
}

// A runner's route and a highway corridor in each market, with a few metres of GPS noise.
function track(path: Fix[]) {
  for (let i = 0; i < 6000; i++) {
    const t = i / 6000 * (path.length - 1)
    const j = Math.floor(t)
    const [lat, lng] = path[j], [endLat, endLng] = path[j + 1]
    add(lat + (endLat - lat) * (t - j), lng + (endLng - lng) * (t - j), 0.00006)
  }
}
track([[37.795, -122.393], [37.808, -122.411], [37.806, -122.431], [37.803, -122.455], [37.81, -122.474]])
track([[37.73, -122.43], [37.63, -122.43], [37.52, -122.36], [37.42, -122.22], [37.33, -122.05], [37.32, -121.9]])
track([[52.516, 13.378], [52.515, 13.35], [52.509, 13.337], [52.511, 13.365], [52.516, 13.378]])
track([[52.57, 13.29], [52.72, 13.05], [52.89, 12.68], [53.16, 12.05], [53.44, 11.33], [53.52, 10.58], [53.55, 10.03]])
track([[35.685, 139.758], [35.691, 139.751], [35.685, 139.743], [35.674, 139.744], [35.677, 139.759], [35.685, 139.758]])
track([[35.66, 139.7], [35.59, 139.58], [35.5, 139.52], [35.44, 139.38], [35.35, 139.15], [35.29, 138.9]])
track([[18.922, 72.833], [18.929, 72.824], [18.943, 72.823], [18.953, 72.812], [18.955, 72.801]])
track([[19.07, 72.9], [19.04, 73.04], [18.97, 73.19], [18.8, 73.34], [18.75, 73.43], [18.69, 73.69], [18.54, 73.84]])
track([[-22.986, -43.229], [-22.985, -43.2], [-22.988, -43.19], [-22.971, -43.181], [-22.962, -43.167]])
track([[-23.54, -46.62], [-23.45, -46.4], [-23.3, -45.96], [-23.16, -45.8], [-23.02, -45.54], [-22.81, -45.19], [-22.57, -44.96]])

// Ten shots per outing. Spread the outings more widely in parks and along coastlines.
const trips: Fix[] = [
  [48.86, 2.35], [40.73, -73.99], [30.04, 31.24], [41.01, 28.97], [1.29, 103.85],
  [-33.87, 151.21], [13.75, 100.5], [19.43, -99.13], [-33.92, 18.42], [35.01, 135.77],
  [51.5, -0.12], [-13.16, -72.54], [25.2, 55.27], [43.77, 11.25], [37.57, 126.98],
  [37.74, -119.59], [44.46, -110.83], [51.42, -116.18], [-2.33, 34.83], [-25.69, -54.44],
  [21.31, -157.86], [-8.65, 115.14], [36.42, 25.43], [-43.95, -176.55], [64.14, -21.94],
]
for (let i = 0; i < 2500; i++) {
  const j = Math.floor(random() * trips.length)
  const spread = j < 15 ? 0.045 : 0.18
  const lat = trips[j][0] + (random() - 0.5) * spread
  const lng = trips[j][1] + (random() - 0.5) * spread
  for (let k = 0; k < 10; k++) add(lat, lng, 0.001)
}

const borders: Fix[] = [[31.75, -106.48], [46.23, 6.11], [-16.8, 180], [51.88, -176.65], [22.52, 114.07]]
for (const [lat, lng] of borders) for (let i = 0; i < 2000; i++) add(lat, lng, 0.08)
const oceanStart = points.length
for (let i = 0; i < 2500; i++) {
  add(5, -140, 6)
  add(30, -40, 5)
}
const count = points.length
assert.equal(count, 100_000)
const columns = { lats: Float64Array.from(points, p => p.lat), lngs: Float64Array.from(points, p => p.lng) }
// One random sample in every 50 consecutive fixes preserves each segment's weight.
const sample = Array.from({ length: 2000 }, (_, i) => i * 50 + Math.floor(random() * 50))
const api = connectReverse(open)
const start = performance.now()
await api.preload()
console.log(`5mb preload ${(performance.now() - start).toFixed(2)} ms. 60,000 track + 25,000 photo + 10,000 border + 5,000 ocean`)

const objects = () => api.reverseGeocodeBatch(points)
const typed = () => api.reverseGeocodeBatch(columns)
type Run = typeof objects
const mib = (bytes: number) => (bytes / 2 ** 20).toFixed(2)
const speed = (ms: number) => `${ms.toFixed(2)} ms, ${Math.round(count * 1000 / ms).toLocaleString("en-US")} points/s`
async function measure(run: Run) {
  global.gc!()
  const profiler = new GCProfiler()
  const before = process.memoryUsage().heapUsed
  profiler.start()
  const start = performance.now()
  const results = await run()
  const ms = performance.now() - start
  const end = process.memoryUsage().heapUsed
  const collections = profiler.stop().statistics
  const peak = Math.max(end, ...collections.map(c => c.beforeGC.heapStatistics.usedHeapSize))
  assert.equal(results.length, count)
  return { ms, peak: peak - before, gc: collections.length, sample: sample.map(i => results[i]) }
}

const first = await measure(typed)
console.log(`First 100,000 after preload (Float64): ${speed(first.ms)}`)
await measure(objects)
const rounds: Record<"objects" | "columns", Awaited<ReturnType<typeof measure>>[]> = { objects: [], columns: [] }
for (let i = 0; i < 5; i++) {
  if (i % 2) rounds.columns.push(await measure(typed))
  rounds.objects.push(await measure(objects))
  if (!(i % 2)) rounds.columns.push(await measure(typed))
}
console.log("Warm 100,000, median of 5 alternating runs. Peak JS heap sampled before GC and at return.")
for (const [key, runs] of Object.entries(rounds)) {
  runs.sort((a, b) => a.ms - b.ms)
  console.log(`${key}: ${speed(runs[2].ms)} (range ${runs[0].ms.toFixed(2)}–${runs[4].ms.toFixed(2)} ms), peak +${mib(Math.max(...runs.map(r => r.peak)))} MiB, ${runs.reduce((n, r) => n + r.gc, 0)} GCs in 5 runs`)
}

// Check timed results against a separate scalar reader, outside the stopwatch.
const scalar = connectReverse(open)
const timed = [first, ...rounds.objects, ...rounds.columns]
for (const [j, i] of sample.entries()) {
  const { lat, lng } = points[i]
  const expected = await scalar.reverseGeocode(lat, lng)
  for (const run of timed) assert.deepEqual(run.sample[j], expected, `point ${i}`)
}
console.log("Scalar parity: 2,000/2,000 (100.0%) for objects and columns, every field")
async function checkResults() {
  const results = await typed()
  for (const [i, country] of ["US", "DE", "JP", "IN", "BR"].entries()) {
    assert.equal(results[i * 12_000]?.country, country, `start of track in ${country}`)
  }
  let land = 0
  for (const [i, result] of results.entries()) {
    if (i >= oceanStart) assert.equal(result, null, `ocean point ${i}`)
    if (!result) continue
    land++
    assert.equal(result.timezone, timezoneOf(result.country, points[i].lat, points[i].lng, result.region), `timezone at ${i}`)
  }
  console.log(`Direct timezone parity: ${land}/${land} land hits. Open ocean: ${count - oceanStart}/${count - oceanStart} null`)
}
global.gc()
const baseline = process.memoryUsage().heapUsed
await checkResults()
global.gc()
console.log(`Heap change after dropping one more 100,000-result batch and forcing GC: ${mib(process.memoryUsage().heapUsed - baseline)} MiB`)
console.log(`Float64 median target ≥800,000 points/s: ${rounds.columns[2].ms <= 125 ? "PASS" : "MISS"}`)
