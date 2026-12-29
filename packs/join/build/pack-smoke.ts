// node packs/join/build/pack-smoke.ts
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const dist = join(root, "dist")
const consumer = mkdtempSync(join(tmpdir(), "geocodelm-consumer-"))
const env = { ...process.env, npm_config_cache: join(consumer, ".npm"), npm_config_offline: "true", DIST: dist }

function which(cmd: string): string | null {
  try {
    return execFileSync("which", [cmd], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null
  } catch {
    return null
  }
}

function findTsc(): string | null {
  const candidates = [
    resolve(root, "../../node_modules/.bin/tsc"),
    which("tsc"),
    ...globSync(join(homedir(), ".bun/install/cache/typescript@*/bin/tsc")).sort().reverse(),
  ].filter((p): p is string => Boolean(p) && existsSync(p!))
  for (const bin of candidates) {
    try {
      execFileSync(bin, ["--version"], { stdio: "ignore" })
      return bin
    } catch {
      // Skip incomplete native shims (e.g. cached TS 7 without platform binary).
    }
  }
  return null
}

const budgets = { autocomplete: 750_000, reverse: 5_500_000, forward: 5_000_000, data: 50_000_000 }
type Name = keyof typeof budgets
const shared = ["index.js", "index.d.ts", "package.json", "README.md", "LICENSE", "NOTICE"]
const adapters = ["geojson", "maplibre", "leaflet", "combobox"].flatMap(n => [n + ".js", n + ".d.ts"])
const worker = ["worker.js", "worker.d.ts"]
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"))
const countries = Object.keys(manifest.files).filter(n => /^[A-Z]{2}$/.test(n))
const br = (...names: string[]) => names.map(name => "files/br/" + name + ".bin")
const expected = {
  autocomplete: [...adapters, ...br("suggest")],
  reverse: [...worker, "reverse.js", "telemetry.js", "telemetry.d.ts", "files/wasm/map.wasm", ...br("reverse-map.bin", "reverse-names.bin")],
  forward: [...worker, ...adapters, "world-worker.js", "world.js", "cli.js", "compat.js", "compat.d.ts",
    ...br("router", "cities", "suggest", "words", "index", "rare", ...Object.keys(manifest.files).filter(n => n.startsWith("world-"))),
    ...["engine", "kernel", "nibbles"].map(n => "files/wasm/" + n + ".wasm")],
  data: ["manifest.json", ...br(...countries, "IN-sights", "RU-sights", "US-sights")],
}

function pack(name: Name) {
  const cwd = join(dist, "packages", name)
  const [info] = JSON.parse(execFileSync("npm", ["pack", "--json", "--offline", "--ignore-scripts", "--pack-destination", consumer],
    { cwd, env, encoding: "utf8" }))
  const file = join(consumer, info.filename)
  const bytes = statSync(file).size
  assert.equal(info.name, "@geocodelm/" + name)
  assert.equal(bytes, info.size)
  console.log(`${info.name} · ${bytes} bytes · ${info.entryCount} files`)
  assert.ok(bytes <= budgets[name], `${name} exceeds ${budgets[name]} bytes`)
  const entries = execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).trim().split("\n")
  assert.deepEqual(entries.sort(), [...shared, ...expected[name]].map(p => "package/" + p).sort())
  return { file, name }
}

// Exercise the actual tarballs without installing packages or resolving optional peers.
function unpack(...packages: ReturnType<typeof pack>[]) {
  for (const { file, name } of packages) {
    const dir = join(consumer, "node_modules/@geocodelm", name)
    mkdirSync(dir, { recursive: true })
    execFileSync("tar", ["-xzf", file, "--strip-components=1", "-C", dir])
    if (name === "forward") {
      const bin = join(consumer, "node_modules/.bin")
      mkdirSync(bin)
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
      symlinkSync(join(dir, pkg.bin.geocodelm), join(bin, "geocodelm"))
    }
  }
}

function check(name: string, script: string, runtimes = [process.execPath], flags: string[] = []) {
  const path = join(consumer, name + ".mjs")
  writeFileSync(path, `import assert from "node:assert/strict"
const nativeFetch = globalThis.fetch
globalThis.fetch = () => assert.fail("Unexpected network request")
` + script)
  for (const runtime of runtimes) {
    execFileSync(runtime, [...flags, path], { cwd: consumer, stdio: "inherit", env })
    console.log(name + " passed in " + (runtime === process.execPath ? "Node" : runtime))
  }
}

try {
  assert.equal(JSON.parse(readFileSync(join(dist, "package.json"), "utf8")).private, true)
  assert.equal(countries.length, 250)
  writeFileSync(join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }))
  const autocomplete = pack("autocomplete"), reverse = pack("reverse"), forward = pack("forward"), data = pack("data")
  unpack(forward)
  check("world-only", `
import { geocode, createGeocoder } from "@geocodelm/forward"
assert.throws(() => import.meta.resolve("@geocodelm/data/package.json"))
assert.equal((await geocode("Tokyo"))?.timezone, "Asia/Tokyo")
assert.equal((await geocode("Tokyo"))?.name, "Tokyo")
assert.equal((await geocode("California"))?.kind, "area")
assert.equal((await geocode("Texas"))?.country, "US")
assert.equal((await geocode("Ontario"))?.country, "CA")
assert.equal((await geocode("Bavaria"))?.name, "Bavaria")
assert.equal((await geocode("Germany"))?.kind, "country")
assert.equal((await geocode({ country: "France" }))?.country, "FR")
assert.equal(await createGeocoder({ fallback: "none" }).geocode("Tokyo"), null)
`)
  const cdn = join(consumer, "cdn")
  execFileSync(process.execPath, [join(root, "build/cdn-export.ts"), dist, cdn], { stdio: "inherit" })
  assert.deepEqual(readFileSync(join(cdn, "manifest.json")), readFileSync(join(dist, "manifest.json")))
  assert.doesNotMatch(readFileSync(join(cdn, "_headers"), "utf8"), /Content-Encoding/i)
  check("remote-assets", `
import { createGeocoder } from "@geocodelm/forward"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { once } from "node:events"
import { join } from "node:path"
const paths = []
const file = path => readFile(join("cdn", path))
const server = createServer(async (req, res) => {
  paths.push(req.url)
  try { res.end(await file(req.url)) } catch { res.writeHead(404).end() }
})
server.listen(0, "127.0.0.1")
await once(server, "listening")
try {
  const baseUrl = "http://127.0.0.1:" + server.address().port
  globalThis.fetch = nativeFetch
  const sdk = createGeocoder({ baseUrl })
  await sdk.suggest("Tokyo")
  assert.deepEqual(paths, ["/br/suggest.bin"])
  for (let i = 0; i < 2; i++) assert.equal((await sdk.geocode("75008", { country: "FR" }))?.name, "Paris")
  assert.equal(paths.filter(p => p === "/br/FR.bin").length, 1)
  const http = createGeocoder({ baseUrl, transport: "http" })
  assert.equal((await http.geocode("75008", { country: "FR" }))?.postcode, "75008")
  assert.ok(paths.includes("/FR.bin"))
  const keys = []
  const r2 = { async get(key) {
    assert.ok(key.startsWith("v1/"))
    keys.push(key)
    const bytes = await file(key.slice(3))
    return { arrayBuffer: async () => Uint8Array.from(bytes).buffer }
  } }
  const bucket = createGeocoder({ r2, r2Prefix: "v1/", baseUrl, fallback: "none" })
  assert.equal((await bucket.geocode("75008", { country: "FR" }))?.postcode, "75008")
  assert.ok(keys.includes("v1/br/FR.bin"))
  const broken = createGeocoder({ transport: "http", r2: { get: async () => ({ arrayBuffer: async () => new ArrayBuffer(3) }) } })
  await assert.rejects(broken.preload({ suggest: true }), /Invalid asset/)

  // Load a fresh module so detection runs in a gzip-only environment.
  globalThis.DecompressionStream = class extends DecompressionStream {
    constructor(format) {
      if (format !== "gzip") throw new TypeError("Unsupported codec")
      super(format)
    }
  }
  const gzip = await import(import.meta.resolve("@geocodelm/forward") + "?gzip")
  assert.equal((await gzip.createGeocoder({ baseUrl }).geocode("75008", { country: "FR" }))?.postcode, "75008")
  assert.ok(paths.includes("/gz/FR.bin"))
} finally { server.close() }
`)
  const browser = join(consumer, "browser.js")
  writeFileSync(browser, `import { createGeocoder } from "@geocodelm/forward"
export const lookup = baseUrl => createGeocoder({ baseUrl, transport: "http" }).geocode("Eiffel Tower")
`)
  execFileSync("bun", ["build", browser, "--target=browser", "--format=esm", "--outfile=" + join(consumer, "bundle.js")],
    { cwd: consumer, stdio: ["ignore", "ignore", "inherit"] })
  check("browser-bundle", `
import { lookup } from "./bundle.js"
assert.equal((await lookup(new URL("./cdn/", import.meta.url).href)).country, "FR")
`)

  unpack(autocomplete, reverse)
  check("standalone", `
import { createAutocomplete, suggest, preload, clearCache } from "@geocodelm/autocomplete"
import { createLocationPicker } from "@geocodelm/autocomplete/combobox"
import { createMapLibreGeocoder } from "@geocodelm/autocomplete/maplibre"
import { createLeafletGeocoder } from "@geocodelm/autocomplete/leaflet"
import { placeToFeature } from "@geocodelm/autocomplete/geojson"
import { reverseGeocode, reverseGeocodeBatch, createReverseGeocoder } from "@geocodelm/reverse"
import { extractExifGps, reverseExifPhoto, enrichGpxTrack, enrichGeoJson } from "@geocodelm/reverse/telemetry"
globalThis.DecompressionStream = undefined
await preload()
const [sf] = await suggest("San Fr")
assert.equal(sf.name, "San Francisco")
assert.deepEqual(sf.highlights, [[0, 6]])
const picker = createLocationPicker({ suggest }, { near: { lat: 35.69, lng: 139.69 }, filter: { radiusKm: 50 } })
async function search(text) {
  picker.setQuery(text)
  if (picker.getState().loading) await new Promise(resolve => {
    const unsubscribe = picker.subscribe(() => {
      if (!picker.getState().loading) { unsubscribe(); resolve() }
    })
  })
  const { error, items } = picker.getState()
  assert.equal(error, null)
  return items
}
assert.equal((await search("Tokoy"))[0].name, "Tokyo")
assert.deepEqual((await search("Tok"))[0].highlights, [[0, 3]])
assert.deepEqual(await search("San Fr"), [])
picker.destroy()
assert.equal(placeToFeature(sf).properties.timezone, "America/Los_Angeles")
await clearCache()
assert.equal((await suggest("Tokyo"))[0].timezone, "Asia/Tokyo")
const map = createMapLibreGeocoder(createAutocomplete())
const [item] = (await map.getSuggestions({ query: "San Fr" })).suggestions
assert.equal((await map.searchByPlaceId({ query: item.placeId })).place.text, "San Francisco")
assert.equal((await createLeafletGeocoder().geocode("Tokyo"))[0].properties.timezone, "Asia/Tokyo")
const tokyo = await reverseGeocode(35.6895, 139.6917)
assert.equal(tokyo.name, "Tokyo")
assert.equal(tokyo.timezone, "Asia/Tokyo")
const batch = await reverseGeocodeBatch([{ lat: 35.6895, lng: 139.6917 }, { lat: 48.8584, lng: 2.2945 }])
assert.deepEqual(batch.map(x => x.timezone), ["Asia/Tokyo", "Europe/Paris"])
const columns = { lats: new Float64Array([35.6895, 48.8584]), lngs: new Float64Array([139.6917, 2.2945]) }
assert.deepEqual(await reverseGeocodeBatch(columns), batch)
const reverse = { reverseGeocode, reverseGeocodeBatch }
// JPEG APP1 with little-endian EXIF GPS at 35°41′22″ N, 139°41′30″ E.
const jpeg = Buffer.from("/9j/4QCIRXhpZgAASUkqAAgAAAABACWIBAABAAAAGgAAAAAAAAAEAAEAAgACAAAATgAAAAIABQADAAAAUAAAAAMAAgACAAAARQAAAAQABQADAAAAaAAAAAAAAAAjAAAAAQAAACkAAAABAAAAFgAAAAEAAACLAAAAAQAAACkAAAABAAAAHgAAAAEAAAD/2Q==", "base64")
const gps = extractExifGps(jpeg)
assert.ok(Math.abs(gps.lat - 35.68944) < 0.00001 && Math.abs(gps.lng - 139.69167) < 0.00001)
assert.equal((await reverseExifPhoto(reverse, jpeg)).place.name, "Tokyo")
const track = await enrichGpxTrack(reverse, '<gpx><trk><trkseg><trkpt lat="48.8584" lon="2.2945"/></trkseg></trk></gpx>')
assert.equal(track.points[0].place.timezone, "Europe/Paris")
const feature = await enrichGeoJson(reverse, {
  type: "Feature", geometry: { type: "Point", coordinates: [139.6917, 35.6895] }, properties: null,
})
assert.equal(feature.properties.geocodelm.name, "Tokyo")
const bad = createReverseGeocoder({ transport: "http", r2: { async get(key) {
  const bytes = key.endsWith(".wasm") ? new ArrayBuffer(5) : await import("node:fs/promises").then(async fs =>
    Uint8Array.from(await fs.readFile(process.env.DIST + "/files/" + key)).buffer)
  return { arrayBuffer: async () => bytes }
} } })
await assert.rejects(bad.preload(), /Invalid asset wasm/)
`, [process.execPath, "bun"])
  check("worker-bindings", `
import { registerHooks } from "node:module"
import { readFile } from "node:fs/promises"
const keys = []
globalThis.bucket = { async get(key) {
  keys.push(key)
  assert.ok(key.startsWith("build/") || key.startsWith("override/"), key)
  const file = await readFile("cdn/" + key.slice(key.indexOf("/") + 1))
  return { arrayBuffer: async () => Uint8Array.from(file).buffer }
} }
// Supply the two module types normally injected by workerd.
registerHooks({
  resolve(name, context, next) {
    if (name === "cloudflare:workers") return { url: name, shortCircuit: true }
    return next(name, context)
  },
  load(url, context, next) {
    if (url === "cloudflare:workers") return { format: "module", shortCircuit: true,
      source: "export const env = { GEOCODELM_R2: globalThis.bucket, GEOCODELM_R2_PREFIX: '/build/' }, waitUntil = () => {}" }
    if (url.endsWith(".wasm")) return { format: "module", shortCircuit: true,
      source: 'import { readFileSync } from "node:fs"; export default new WebAssembly.Module(readFileSync(new URL(import.meta.url)))' }
    return next(url, context)
  }
})
const { createGoogleCompat } = await import("@geocodelm/forward/compat")
const result = await createGoogleCompat().geocode({ address: "75008", componentRestrictions: { country: "FR" } })
assert.match(result.results[0].formatted_address, /Paris/)
assert.ok(keys.includes("build/br/FR.bin"))
const { createLeafletGeocoder } = await import("@geocodelm/forward/leaflet")
const { createMapLibreGeocoder } = await import("@geocodelm/forward/maplibre")
const leaflet = createLeafletGeocoder(undefined, undefined, { country: "FR" })
assert.equal((await leaflet.geocode("75008"))[0].properties.postcode, "75008")
const map = await createMapLibreGeocoder().forwardGeocode({ query: "75008", countries: ["FR"] })
assert.equal(map.features[0].properties.postcode, "75008")
const worker = await import("@geocodelm/forward")
const custom = worker.createGeocoder({ r2Prefix: "override" })
assert.equal((await custom.geocode("75008", { country: "FR" })).name, "Paris")
assert.ok(keys.includes("override/br/FR.bin"))
const reverse = await import("@geocodelm/reverse")
assert.equal((await reverse.reverseGeocode(35.6895, 139.6917)).timezone, "Asia/Tokyo")
assert.ok(keys.includes("build/br/reverse-map.bin.bin"))
const { default: world } = await import("@geocodelm/forward/world-worker")
const response = await world.fetch(new Request("https://world.test/", {
  method: "POST", body: JSON.stringify(["forward", "Tokyo"])
}))
assert.equal((await response.json()).country, "JP")
assert.ok(keys.includes("build/br/world-places.bin.bin"))
const before = keys.length
const override = worker.createGeocoder({ baseUrl: "https://example.test/", transport: "http",
  fetch: async url => new Response(await readFile(process.env.DIST + "/files" + url.pathname)) })
assert.equal((await override.suggest("Tokyo"))[0].name, "Tokyo")
assert.equal(keys.length, before)
`, [process.execPath], ["--conditions=workerd"])
  unpack(data)
  check("country-packs", `
import { countries, manifest, filesUrl } from "@geocodelm/data"
import { createGeocoder, geocode, geocodeBatch, reverseGeocode, suggest } from "@geocodelm/forward"
import { createLocationPicker } from "@geocodelm/forward/combobox"
import { createGoogleCompat, createMapboxCompat } from "@geocodelm/forward/compat"
import { createMapLibreGeocoder } from "@geocodelm/forward/maplibre"
import { createLeafletGeocoder } from "@geocodelm/forward/leaflet"
import { nearbyToFeature } from "@geocodelm/forward/geojson"
assert.equal(countries.length, 250)
assert.equal(Object.keys(manifest.files).length, 253)
assert.ok(filesUrl.href.endsWith("/files/"))
const picker = createLocationPicker({ suggest })
assert.equal(picker.getInputProps().role, "combobox")
picker.destroy()
const crm = await geocodeBatch(["94105-1234", { city: "San Francisco", country: "United States" }, "Remote"])
assert.deepEqual([crm[0].postcode, crm[1].country, crm[2]], ["94105", "US", null])
let misses = 0
const local = createGeocoder({ fallback: async () => { misses++; return null } })
assert.deepEqual(await local.geocodeBatch([{ city: "asdfgh", country: "United States" },
  { locality: " asdfgh ", country: "USA" }]), [null, null])
assert.equal(misses, 1)
assert.deepEqual(await local.geocodeBatch([{ city: "asdfgh", country: "US" },
  { city: "ASDFGH", country: "US" }]), [null, null])
assert.equal(misses, 3)
const query = { city: "Springfield", region: "MI", country: "US" }
const hit = await geocode(query)
assert.equal(hit.region, "Michigan")
assert.equal(hit.matchCode.region, "exact")
assert.equal(hit.timezone, "America/Detroit")
assert.equal((await geocode("Statue of Liberty", { country: "US" })).kind, "sight")
const paris = await reverseGeocode(48.8584, 2.2945, { landmarks: "load" })
assert.equal(nearbyToFeature(paris).properties.landmarks[0].name, "Eiffel Tower")
assert.equal((await createMapLibreGeocoder().forwardGeocode({ query: "San Francisco" })).features[0].text, "San Francisco")
assert.equal((await createLeafletGeocoder().geocode("Springfield, Illinois"))[0].properties.region, "Illinois")
const g = createGoogleCompat(undefined, { hybrid: { escalate: async () => ({ status: "ZERO_RESULTS", results: [] }) } })
const m = createMapboxCompat(undefined, { hybrid: { escalate: async () => ({ type: "FeatureCollection", features: [] }) } })
assert.equal((await g.geocode({ address: query })).results[0].geometry.location_type, "APPROXIMATE")
assert.equal((await m.forward(query)).features[0].properties.timezone, "America/Detroit")
const street = "10 Downing Street, London"
await g.geocode({ address: street })
await m.forward(street)
for (const client of [g, m]) {
  assert.equal(client.stats().localHits, 1)
  assert.equal(client.stats().escalatedHits, 1)
}
`, [process.execPath, "bun"])

  const cli = (args: string[], input = "") => execFileSync(join(consumer, "node_modules/.bin/geocodelm"), args,
    { cwd: consumer, env, input, encoding: "utf8" })
  assert.equal(JSON.parse(cli(["inspect", "--json"])).packCount, 250)
  assert.equal(JSON.parse(cli(["San Fransisco CA", "--json"])).name, "San Francisco")
  assert.match(cli(["batch", "--quiet", "--reverse"], "lat,lng\n35.6895,139.6917\n"), /Asia\/Tokyo/)
  assert.match(cli(["batch", "--quiet", "--city-column=city", "--region-column=state", "--country-column=cc"],
    "city,state,cc\nSpringfield,MI,US\n"), /Michigan,US,town,.*America\/Detroit/)
  console.log("Packaged geocodelm CLI passed")

  const ts = join(consumer, "consumer.ts")
  writeFileSync(ts, `
import { createAutocomplete, type Suggestion } from "@geocodelm/autocomplete"
import { createLocationPicker } from "@geocodelm/autocomplete/combobox"
import { placeToFeature } from "@geocodelm/autocomplete/geojson"
import { createMapLibreGeocoder } from "@geocodelm/autocomplete/maplibre"
import { createLeafletGeocoder } from "@geocodelm/autocomplete/leaflet"
import { createReverseGeocoder, type Nearby } from "@geocodelm/reverse"
import { extractExifGps, reverseExifPhoto, enrichGpxTrack, enrichGeoJson } from "@geocodelm/reverse/telemetry"
import { createGeocoder, type QueryInput, type StructuredQuery, type MatchCode, type MatchStatus, type Place } from "@geocodelm/forward"
import { createGoogleCompat, createMapboxCompat } from "@geocodelm/forward/compat"
import { createLocationPicker as createForwardPicker } from "@geocodelm/forward/combobox"
import { createMapLibreGeocoder as createForwardMap } from "@geocodelm/forward/maplibre"
import { createLeafletGeocoder as createForwardLeaflet } from "@geocodelm/forward/leaflet"
import { placesToFeatureCollection } from "@geocodelm/forward/geojson"
import { countries, filesUrl, manifest } from "@geocodelm/data"
const picker = createAutocomplete()
createMapLibreGeocoder(picker)
createLeafletGeocoder(undefined, picker)
const hits: Suggestion[] = await picker.suggest("San Fr", { near: { lat: 37.8, lng: -122.4 }, radiusKm: 50 })
createLocationPicker(picker, { filter: { radiusKm: 50 } }).select(hits[0])?.highlights
placeToFeature(hits[0])
placesToFeatureCollection(hits)
const reverse = createReverseGeocoder()
const point: Nearby | null = await reverse.reverseGeocode(35, 139)
const coords = new Float64Array([35, 139])
await reverse.reverseGeocodeBatch(coords)
await reverse.reverseGeocodeBatch(new Float32Array(coords))
await reverse.reverseGeocodeBatch({ lats: coords.subarray(0, 1), lngs: coords.subarray(1) })
await reverse.reverseGeocodeBatch([{ lat: 35, lng: 139 }] as const)
const jpeg = new Uint8Array()
extractExifGps(jpeg)
await reverseExifPhoto(reverse, jpeg)
await enrichGpxTrack(reverse, "<gpx/>")
await enrichGeoJson(reverse, { type: "FeatureCollection", features: [] })
const sdk = createGeocoder({ r2: { get: async key => null }, r2Prefix: "v1" })
createForwardPicker(sdk).setQuery("Tokoy")
createForwardMap(sdk)
createForwardLeaflet(undefined, sdk)
const input: StructuredQuery = { locality: "Paris", country: "France" }
const queries: QueryInput[] = ["Tokyo", input]
const results: (Place | null)[] = await sdk.geocodeBatch([...queries, { query: input }, { text: "Paris" }])
// @ts-expect-error A wrapped batch item requires query or text.
await sdk.geocodeBatch([{ options: { country: "US" } }])
const code: MatchCode = (await sdk.candidates(input))[0].matchCode
const status: MatchStatus = code.locality
const zone: string | null = (await createMapboxCompat(sdk).forward(input)).features[0].properties.timezone ?? null
await createGoogleCompat(sdk).geocode({ address: input })
console.log(point?.timezone, results, status, zone, countries.length, filesUrl.href, manifest.buildId)
`)
  const tsc = findTsc()
  assert.ok(tsc, "A working TypeScript compiler is required")
  for (const flags of [[], ["--customConditions", "workerd"]]) {
    execFileSync(tsc, ["--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext", ...flags, ts],
      { cwd: consumer, stdio: "inherit" })
  }
  console.log("Consumer strict TypeScript passed for Node and workerd")
  const probe = resolve(root, "../../bench/runtime/workerd-isolate-mem.ts")
  for (const flags of [["--scenario=mixed"], ["--world-service", "--scenario=concurrent", "--assets=" + cdn]]) {
    execFileSync(process.execPath, [probe, dist, "--worker-only", ...flags], { stdio: "inherit" })
  }
  console.log("Single and split workspace Workers passed")
} finally {
  rmSync(consumer, { recursive: true, force: true })
}
