import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { once } from "node:events"
import { copyFileSync, globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { gzipSync } from "node:zlib"

const cache = join(homedir(), ".bun/install/cache/@cloudflare/workerd-darwin-arm64@*/bin/workerd")
const bin = globSync(cache).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1)
assert(bin, "No cached darwin-arm64 workerd")
assert.equal(process.arch, "arm64")
assert.match(execFileSync("file", ["-b", bin], { encoding: "utf8" }), /arm64/)
const limitMiB = 128
console.log(execFileSync(bin, ["--version"], { encoding: "utf8" }).trim(), `darwin-arm64 | offline | ${limitMiB} MiB per isolate`)

const gzip = bytes => gzipSync(bytes, { level: 9 }).length
const now = () => performance.now()
const cities = [
  ["Paris, France", 48.8584, 2.2945, "Europe/Paris"],
  ["東京", 35.6895, 139.6917, "Asia/Tokyo"],
  ["San Francisco, CA", 37.7749, -122.4194, "America/Los_Angeles"],
  ["Sydney, Australia", -33.8688, 151.2093, "Australia/Sydney"],
]

// The reader uses instantiate(Module) once and never shrinks its exported memory.
// Read the current buffer after every response, since grow can replace the buffer.
function probe(reverse) {
  return `
    import worker from "./worker.js"
    ${reverse ? 'import map from "./map.bin"; import names from "./names.bin"' : ""}
    let seq = 0
    const memories = new Set()
    const instantiate = WebAssembly.instantiate
    WebAssembly.instantiate = async (...args) => {
      const result = await instantiate(...args)
      for (const value of Object.values((result.instance ?? result).exports)) {
        if (value instanceof WebAssembly.Memory) memories.add(value)
      }
      return result
    }
    export default { async fetch(request) {
      const response = await worker.fetch(request)
      let linear = 0
      for (const memory of memories) linear += memory.buffer.byteLength
      response.headers.set("X-Sequence", String(++seq))
      response.headers.set("X-Linear", String(linear))
      ${reverse ? 'response.headers.set("X-Inputs", String(map.byteLength + names.byteLength))' : ""}
      return response
    }}
  `
}

function config(files, reverse) {
  const modules = files.map(name => {
    const type = name.endsWith(".bin") ? "data" : name.endsWith(".wasm") ? "wasm" : "esModule"
    return `(name="${name}", ${type}=embed "../${name}")`
  })
  return `using Workerd = import "/workerd/workerd.capnp";
    const config :Workerd.Config = (
      services = [(name="offline", network=(allow=[])), (name="geo", worker=(
        compatibilityDate="2026-11-01", globalOutbound="offline", limits=(memoryMb=${limitMiB}),
        modules=[(name="probe.js", esModule=${JSON.stringify(probe(reverse))}), ${modules.join(",")}]
      ))],
      sockets=[(name="http", address="127.0.0.1:0", http=(), service="geo")]
    );`
}

async function verify(service, root = join(import.meta.dirname, `worker-${service}`)) {
  const reverse = service === "reverse"
  const files = reverse
    ? ["worker.js", "index.js", "timezone.js", "map.wasm", "map.bin", "names.bin"]
    : ["worker.js", "dist/index.js", "timezone.js", "dist/model.bin"]
  const modules = files.map(name => readFileSync(join(root, name)))
  const combined = gzip(Buffer.concat(modules))
  const summed = modules.reduce((sum, bytes) => sum + gzip(bytes), 0)
  console.log(`${service} gzip-9 B: combined=${combined} summed=${summed}`)
  assert(Math.max(combined, summed) < 10_000_000)
  assert(Math.max(combined, summed) <= (reverse ? 9_800_000 : 9_600_000))

  const dir = mkdtempSync(join(root, ".verify-"))
  writeFileSync(join(dir, "worker.capnp"), config(files, reverse))
  const proc = spawn(bin, ["serve", "worker.capnp", "--inspector-addr=127.0.0.1:0", "--control-fd=3"], {
    cwd: dir, stdio: ["ignore", "inherit", "inherit", "pipe"],
  })
  const signal = AbortSignal.timeout(90_000)
  const startup = setTimeout(() => proc.kill("SIGKILL"), 5000)
  const timeout = setTimeout(() => proc.kill("SIGKILL"), 90_000)
  let ws
  try {
    const ports = {}
    for await (const line of createInterface({ input: proc.stdio[3] })) {
      const { event, port } = JSON.parse(line)
      ports[event] = port
      if (ports.listen && ports["listen-inspector"]) break
    }
    assert(ports.listen && ports["listen-inspector"], "workerd startup failed")
    clearTimeout(startup)
    ws = new WebSocket("ws://127.0.0.1:" + ports["listen-inspector"] + "/geo")
    await once(ws, "open", { signal })

    let samples = 0, peak = { bytes: 0 }, linear = 0, requests = 0
    async function sample() {
      ws.send(JSON.stringify({ id: ++samples, method: "Runtime.getHeapUsage" }))
      const [event] = await once(ws, "message", { signal })
      const { id, result } = JSON.parse(event.data)
      assert.equal(id, samples)
      // Count the whole allocated V8 heap, including unused capacity.
      const { totalSize, embedderHeapUsedSize, backingStorageSize } = result
      const heap = totalSize + embedderHeapUsedSize
      const bytes = heap + backingStorageSize
      assert(Number.isFinite(bytes))
      if (bytes > peak.bytes) peak = { bytes, heap, backing: backingStorageSize }
    }

    async function request(path, status = 200, method = "GET", body) {
      const response = await fetch("http://127.0.0.1:" + ports.listen + path, {
        method, signal, body, duplex: "half", headers: body ? { "Content-Type": "application/json" } : {},
      })
      const text = await response.text()
      assert.equal(response.status, status, path + " " + text.slice(0, 200))
      const headers = response.headers
      assert.equal(Number(headers.get("X-Sequence")), ++requests, "Isolate reset")
      assert.equal(headers.get("Access-Control-Allow-Origin"), "*")
      assert.equal(headers.get("Access-Control-Allow-Methods"), "GET, POST, OPTIONS")
      assert.equal(headers.get("Access-Control-Allow-Headers"), "Content-Type")
      const wasm = Number(headers.get("X-Linear"))
      if (reverse) {
        assert(wasm > 0 && wasm % 65536 === 0, "Missing WASM pages")
        assert.equal(headers.get("X-Inputs"), "0", "Data modules were not detached")
      }
      if (requests > 1) assert.equal(wasm, linear, "Unexpected change in WASM memory")
      linear = wasm
      if (status === 204) return assert.equal(text, "")
      assert.match(headers.get("Content-Type"), /^application\/json/)
      const value = JSON.parse(text)
      if (status >= 400) assert(typeof value.error === "string" && value.error.length)
      return value
    }

    await sample()
    let done = false
    const run = exercise(service, request).finally(() => { done = true })
    const poll = async () => {
      do { await sample() } while (!done)
      await sample()
    }
    const [stats] = await Promise.all([run, poll()]).catch(error => {
      console.error(`${service} before failure: sampled=${peak.bytes + linear} B including wasm=${linear} B`)
      throw error
    })
    // Charge the full, fixed WASM allocation even against pre-open samples.
    const total = peak.bytes + linear
    console.log(`${service} ${stats.model} peak B: heap+embedder=${peak.heap} backing=${peak.backing} wasm=${linear} total=${total} samples=${samples}`)
    console.log(`${service} ms: warm(2000) p50=${stats.p50.toFixed(3)} p95=${stats.p95.toFixed(3)} batch(${stats.n})=${stats.batch.toFixed(2)} (${Math.round(stats.n * 1000 / stats.batch)}/s) resets=0`)
    if (!reverse) assert(peak.backing >= modules.at(-1).length, "Missing model memory")
    assert(total < 115_000_000)
    assert(total <= (reverse ? 112_000_000 : 110_000_000))
  } finally {
    clearTimeout(startup)
    clearTimeout(timeout)
    ws?.close()
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill()
      await once(proc, "exit")
    }
    rmSync(dir, { recursive: true, force: true })
  }
}

async function exercise(service, request) {
  const reverse = service === "reverse"
  const route = reverse ? "/reverse" : "/geocode"
  const path = ([q, lat, lng]) => reverse ? `/reverse?lat=${lat}&lng=${lng}` : "/geocode?q=" + encodeURIComponent(q)
  const post = (body, status = 200) => request("/batch", status, "POST", JSON.stringify(body))
  const start = now()
  const first = await request(path(cities[0]))
  const cold = now() - start
  console.log(`${service} cold open: ${cold.toFixed(2)} ms`)
  assert(cold <= 1500)
  assert.equal(first.timezone, "Europe/Paris")
  assert.deepEqual(await request(path(cities[0]).replace(route, "/")), first)
  const health = await request("/health")
  const model = reverse ? (process.argv.includes("--reverse-10mb") ? "10mb" : "5mb") : "cf-pro-9mb"
  assert.deepEqual(health, {
    ok: true, service: "geocodelm-" + service, timezone: true, [reverse ? "tier" : "model"]: model,
  })
  await request("/batch", 204, "OPTIONS")
  assert.deepEqual(await request("/missing", 404), { error: "Not found" })
  await request("/batch", 405)
  await request(route, 405, "POST")
  await request("/health", 405, "DELETE")
  await request("/batch", 400, "POST", "{")
  const limit = (reverse ? 2 : 1) * 1024 * 1024
  const single = reverse ? { lats: [48.8584], lngs: [2.2945] } : { queries: ["Paris, France"] }
  // Keep the JSON valid and its character count below the byte limit in all three cases.
  const payload = JSON.stringify({ ...single, note: "東京" })
  const atLimit = payload + " ".repeat(limit - Buffer.byteLength(payload))
  assert.deepEqual(await request("/batch", 200, "POST", atLimit), { results: [first] })
  const chunked = ReadableStream.from([Buffer.from(atLimit), Buffer.from(" ")])
  for (const body of [atLimit + " ", chunked]) {
    assert.deepEqual(await request("/batch", 413, "POST", body), { error: "Request body too large" })
  }
  for (const body of [null, [], {}, true]) await post(body, 400)
  for (const city of cities) assert.equal((await request(path(city))).timezone, city[3])

  const times = []
  const n = reverse ? 10000 : 1000
  let batch
  if (reverse) {
    assert.deepEqual(first, {
      name: "Paris", formatted: "Paris, Île-de-France, France", region: "Île-de-France", country: "FR",
      timezone: "Europe/Paris", lat: 48.8565, lng: 2.343, match: "inside", distanceKm: 3.55,
    })
    const localized = await request(path(cities[0]) + "&lang=es")
    assert.equal(localized.formatted, "Paris, Île-de-France, Francia")
    const edge = []
    for (const lat of [-90, -89.999, -16.8, 66, 68, 71, 89.999, 90]) {
      for (const lng of [-180, -179.99, 179.99, 180]) edge.push({ lat, lng })
    }
    const singles = []
    for (const { lat, lng } of edge) {
      const hit = await request(`/reverse?lat=${lat}&lng=${lng}`)
      if (lat === -16.8) assert.equal(hit?.timezone, "Pacific/Fiji")
      singles.push(hit)
    }
    assert.deepEqual((await post({ points: edge })).results, singles)
    assert.deepEqual((await post({ lats: [48.8584, 0], lngs: [2.2945, -140], language: "es" })).results, [localized, null])
    for (const args of ["", "lat=0", "lng=1", "lat=&lng=1", "lat=1&lng=NaN", "lat=-91&lng=1", "lat=0&lng=181"]) {
      await request("/reverse?" + args, 400)
    }
    for (const body of [
      { points: [] }, { points: [null] }, { points: [{ lat: 0, lng: "1" }] }, { points: [{ lat: 91, lng: 0 }] },
      { points: Array(n + 1).fill(edge[0]) }, { lats: [1], lngs: [] }, { lats: [null], lngs: [0] },
      { lats: [0], lngs: [-181] }, { points: edge, language: 1 }, { points: edge, lats: [], lngs: [] },
    ]) await post(body, 400)

    // Mix city tracks with worldwide points, preserving nulls and order across both HTTP shapes.
    const points = Array.from({ length: n }, (_, i) => {
      if (i < edge.length) return edge[i]
      if (i % 5 === 0) return { lat: ((i * 7919) % 18000) / 100 - 90, lng: ((i * 3571) % 36000) / 100 - 180 }
      const [, lat, lng] = cities[i % cities.length]
      return { lat: lat + (i % 137) / 2000, lng: lng + (i % 79) / 2000 }
    })
    const expected = []
    for (const { lat, lng } of points.slice(0, 2000)) {
      const url = `/reverse?lat=${lat}&lng=${lng}`
      const before = now()
      expected.push(await request(url))
      times.push(now() - before)
    }
    const before = now()
    const { results } = await post({ points })
    batch = now() - before
    assert.equal(results.length, n)
    assert.deepEqual(results.slice(0, 2000), expected)
    assert.deepEqual((await post({ lats: points.map(p => p.lat), lngs: points.map(p => p.lng) })).results, results)
  } else {
    const raw = await request("/?q=hello%20world&minConfidence=0")
    assert(raw && raw.confidence < 0.2)
    assert.equal(await request("/?q=hello%20world"), null)
    assert.equal(await request("/?q=hello%20world&minConfidence=0.2"), null)
    assert.equal(await request("/?q=!!&minConfidence=0"), null)
    assert.deepEqual((await post({ queries: ["hello world", " Paris, France "], minConfidence: 0 })).results, [raw, first])
    for (const args of ["", "q=%20", "q=" + "a".repeat(513), ...["", "-1", "1.1", "NaN"].map(x => "q=Paris&minConfidence=" + x)]) {
      await request("/geocode?" + args, 400)
    }
    for (const body of [
      { queries: [] }, { queries: [null] }, { queries: ["x".repeat(513)] }, { queries: Array(n + 1).fill("Paris") },
      ...[null, "0", -0.1, 2].map(minConfidence => ({ queries: ["Paris"], minConfidence })),
    ]) await post(body, 400)

    const queries = Array.from({ length: 2000 }, (_, i) => {
      if (i % 7 === 0) return "hello world"
      const [name] = cities[i % cities.length]
      return i % 5 === 0 ? name : `${i + 1} Main Street, ${name}`
    })
    const expected = []
    for (const q of queries) {
      const url = "/geocode?q=" + encodeURIComponent(q)
      const before = now()
      expected.push(await request(url))
      times.push(now() - before)
    }
    const before = now()
    const { results } = await post({ queries: queries.slice(0, n) })
    batch = now() - before
    assert.deepEqual(results, expected.slice(0, n))
  }
  assert.deepEqual(await request(path(cities[0])), first)
  times.sort((a, b) => a - b)
  return { model, p50: times[999], p95: times[1899], n, batch }
}

// Reproduce the rejected candidate without overwriting any deployment files.
if (process.argv.includes("--reverse-10mb")) {
  const root = join(import.meta.dirname, "worker-reverse")
  const candidate = mkdtempSync(join(root, ".candidate-"))
  try {
    for (const file of ["map.bin", "names.bin", "map.wasm"]) {
      copyFileSync(join(import.meta.dirname, "../models/reverse/10mb/dist", file), join(candidate, file))
    }
    for (const file of ["index.js", "timezone.js"]) copyFileSync(join(root, file), join(candidate, file))
    const worker = readFileSync(join(root, "worker.js"), "utf8").replace('"5mb"', '"10mb"')
    writeFileSync(join(candidate, "worker.js"), worker)
    await verify("reverse", candidate)
  } finally {
    rmSync(candidate, { recursive: true, force: true })
  }
} else {
  await verify("forward")
  await verify("reverse")
}
console.log("All assertions passed.")
