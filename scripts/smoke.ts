// node scripts/smoke.ts
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const dist = join(root, "dist")
const consumer = mkdtempSync(join(tmpdir(), "geocodelm-consumer-"))
const env = { ...process.env, DIST: dist, GEOCODELM_DATA: "" }

const budgets = { autocomplete: 750_000, reverse: 5_500_000, forward: 5_150_000 }
type Name = keyof typeof budgets
const shared = ["addresses.js", "index.js", "index.d.ts", "README.md", "LICENSE", "NOTICE"]
const adapters = ["maplibre", "leaflet"].flatMap(n => [n + ".js", n + ".d.ts"])
const worker = ["worker.js", "worker.d.ts"]
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"))
const countries = Object.keys(manifest.files).filter(n => /^[A-Z]{2}$/.test(n))
const br = (...names: string[]) => names.map(name => "files/br/" + name + ".bin")
const expected = {
  autocomplete: [...adapters, ...br("suggest")],
  reverse: [...worker, "reverse.js", "files/wasm/map.wasm", ...br("reverse-map.bin", "reverse-names.bin")],
  forward: [...worker, ...adapters, "world-worker.js", "world.js", "cli.js", "compat.js", "compat.d.ts",
    ...br("router", "cities", "suggest", "words", "index", "rare", ...Object.keys(manifest.files).filter(n => n.startsWith("world-"))),
    ...manifest.wasm.filter((f: string) => f !== "map.wasm").map((f: string) => "files/wasm/" + f)],
}

const subpaths = {
  autocomplete: ["./leaflet", "./maplibre"],
  reverse: [],
  forward: ["./compat", "./leaflet", "./maplibre", "./world-worker"],
}

// Accept only chunks reachable from an entry point, so stale chunks fail the inventory check.
function sharedChunks(dir: string) {
  const chunks = new Set<string>()
  function visit(name: string) {
    const code = readFileSync(join(dir, name), "utf8")
    assert.doesNotMatch(code, /["'`]geocodelm\//)
    for (const [, chunk] of code.matchAll(/["'`]\.\/(chunk-[\w-]+\.js)["'`]/g)) {
      if (chunks.has(chunk)) continue
      chunks.add(chunk)
      visit(chunk)
    }
  }
  visit("index.js")
  visit("worker.js")
  assert.ok(chunks.size, `Missing shared chunk in ${dir}`)
  return [...chunks]
}

function pack(name: Name) {
  const cwd = join(root, "packages", name)
  const file = execFileSync("bun", ["pm", "pack", "--destination", consumer, "--ignore-scripts", "--quiet"],
    { cwd, env, encoding: "utf8" }).trim().split("\n").pop()!
  return verifyTarball(name, file)
}

function verifyTarball(name: Name, file: string) {
  const cwd = join(root, "packages", name)
  const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"))
  const bytes = statSync(file).size
  assert.equal(pkg.name, "@geocodelm/" + name)
  const packed = JSON.parse(execFileSync("tar", ["-xOzf", file, "package/package.json"], { encoding: "utf8" }))
  assert.equal(packed.name, pkg.name)
  assert.equal(packed.version, pkg.version)
  assert.equal(packed.publishConfig.access, "public")
  assert(!packed.private)
  const entries = execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).trim().split("\n")
  console.log(`${pkg.name} · ${bytes} bytes · ${entries.length} files`)
  assert.ok(bytes <= budgets[name], `${name} exceeds ${budgets[name]} bytes`)
  const chunks = name === "forward" || name === "reverse" ? sharedChunks(join(cwd, "dist")) : []
  assert.deepEqual(entries.sort(), ["package/package.json", ...[...shared, ...expected[name], ...chunks].map(p => "package/dist/" + p)].sort())
  return { file, name }
}

// Exercise the actual tarballs without installing packages or resolving optional peers.
function unpack(...packages: ReturnType<typeof pack>[]) {
  for (const { file, name } of packages) {
    const dir = join(consumer, "node_modules/@geocodelm", name)
    mkdirSync(dir, { recursive: true })
    execFileSync("tar", ["-xzf", file, "--strip-components=1", "-C", dir])
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
    assert.deepEqual(Object.keys(pkg.exports).sort(), [".", ...subpaths[name]])
    if (name === "forward") {
      const bin = join(consumer, "node_modules/.bin")
      mkdirSync(bin)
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

function checkRelease(dir: string) {
  const { plan } = JSON.parse(readFileSync(join(dir, "publish-plan.json"), "utf8"))
  const workspaces = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).workspaces
  const packages = globSync(workspaces.map((pattern: string) => pattern + "/package.json"), { cwd: root })
    .map(file => JSON.parse(readFileSync(join(root, file), "utf8")))
    .filter(pkg => !pkg.private)
  const names = new Map(Object.keys(budgets).map(name => ["@geocodelm/" + name, name as Name]))
  assert.deepEqual(packages.map(pkg => pkg.name).sort(), [...names.keys()].sort())
  const { version } = packages[0]
  for (const pkg of packages) assert.equal(pkg.version, version)
  // A retry after a partial publish includes only the packages still missing on npm.
  for (const release of plan.flat()) {
    if (release.kind !== "publish") continue
    const name = names.get(release.name)
    assert(name, "Unexpected public package: " + release.name)
    assert.equal(release.version, version)
    assert.equal(release.access, "public")
    verifyTarball(name, join(dir, release.tarball.path))
  }
}

function smoke() {
  writeFileSync(join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }))
  const autocomplete = pack("autocomplete"), reverse = pack("reverse"), forward = pack("forward")
  unpack(forward)
  check("world-only", `
import { geocode, createGeocoder } from "@geocodelm/forward"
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
  execFileSync(process.execPath, [join(root, "scripts/cdn-export.ts"), dist, cdn], { stdio: "inherit" })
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
} finally { server.close() }
`)
  // Codec detection is cached in the shared chunk. Start a fresh runtime for gzip.
  check("gzip-only", `
import { readFile } from "node:fs/promises"
globalThis.DecompressionStream = class extends DecompressionStream {
  constructor(format) {
    if (format !== "gzip") throw new TypeError("Unsupported codec")
    super(format)
  }
}
const { createGeocoder } = await import("@geocodelm/forward")
const paths = []
const sdk = createGeocoder({ baseUrl: "https://example.test/", async fetch(url) {
  paths.push(url.pathname)
  return new Response(await readFile("cdn" + url.pathname))
} })
assert.equal((await sdk.geocode("75008", { country: "FR" }))?.postcode, "75008")
assert.ok(paths.includes("/gz/FR.bin"))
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
import { createMapLibreGeocoder } from "@geocodelm/autocomplete/maplibre"
import { createLeafletGeocoder } from "@geocodelm/autocomplete/leaflet"
import { reverseGeocode, reverseGeocodeBatch, createReverseGeocoder } from "@geocodelm/reverse"
globalThis.DecompressionStream = undefined
await preload()
const [sf] = await suggest("San Fr")
assert.equal(sf.name, "San Francisco")
assert.deepEqual(sf.highlights, [[0, 6]])
assert.equal(sf.timezone, "America/Los_Angeles")
const nearby = { near: { lat: 35.69, lng: 139.69 }, radiusKm: 50 }
assert.equal((await suggest("Tokoy", nearby))[0].name, "Tokyo")
assert.deepEqual((await suggest("Tok", nearby))[0].highlights, [[0, 3]])
assert.deepEqual(await suggest("San Fr", nearby), [])
await clearCache()
assert.equal((await suggest("Tokyo"))[0].timezone, "Asia/Tokyo")
const map = createMapLibreGeocoder(createAutocomplete())
const [item] = (await map.getSuggestions({ query: "San Fr" })).suggestions
assert.equal((await map.searchByPlaceId({ query: item.placeId })).place.text, "San Francisco")
assert.equal((await createLeafletGeocoder().geocode("Tokyo"))[0].properties.timezone, "Asia/Tokyo")
const requests = []
globalThis.fetch = async (url, init) => {
  requests.push([url.origin, url.pathname, init.headers.Range])
  throw new TypeError("Offline")
}
const tokyo = await reverseGeocode(35.6895, 139.6917)
assert.equal(requests.length, 2)
assert.ok(requests.some(([, key]) => key.startsWith("/v6/houses/gps-")))
assert.ok(requests.some(([, key]) => key.startsWith("/v8/places/metadata-")))
for (const [host, , range] of requests) {
  assert.equal(host, "https://data.geocodelm.cyrusnewday.com")
  assert.ok(range.startsWith("bytes="))
}
assert.equal(tokyo.name, "Tokyo")
assert.equal(tokyo.timezone, "Asia/Tokyo")
const batch = await reverseGeocodeBatch([{ lat: 35.6895, lng: 139.6917 }, { lat: 48.8584, lng: 2.2945 }])
assert.deepEqual(batch.map(x => x.timezone), ["Asia/Tokyo", "Europe/Paris"])
const columns = { lats: new Float64Array([35.6895, 48.8584]), lngs: new Float64Array([139.6917, 2.2945]) }
assert.deepEqual(await reverseGeocodeBatch(columns), batch)
assert.deepEqual(await reverseGeocodeBatch(new Float64Array([35.6895, 139.6917, 48.8584, 2.2945])), batch)
const bad = createReverseGeocoder({ transport: "http", r2: { async get(key) {
  const bytes = key.endsWith(".wasm") ? new ArrayBuffer(5) : await import("node:fs/promises").then(async fs =>
    Uint8Array.from(await fs.readFile(process.env.DIST + "/files/" + key)).buffer)
  return { arrayBuffer: async () => bytes }
} } })
await assert.rejects(bad.preload(), /Invalid asset wasm/)
`, [process.execPath, "bun"])
  if (process.env.GEOCODELM_LIVE) check("public-map", `
import { geocode, candidates } from "@geocodelm/forward"
import { reverseGeocode } from "@geocodelm/reverse"
import { suggest } from "@geocodelm/autocomplete"
const requests = []
globalThis.fetch = async (url, init) => {
  requests.push([url, init.headers.Range])
  return nativeFetch(url, init)
}
const query = "10 Downing Street, London"
const place = await geocode(query)
assert.deepEqual([place.lat, place.lng], [51.5034937, -0.1276938])
assert.equal((await geocode({ street: "10 Downing Street", city: "London" })).id, place.id)
assert.equal((await candidates(query))[0].id, place.id)
assert.equal(requests.length, 2)
assert.equal((await reverseGeocode(place.lat, place.lng)).formatted, place.formatted)
assert.equal((await suggest("1 Downing Street, London")).some(s => s.lat === place.lat && s.lng === place.lng), true)
assert.equal(requests.length, 5)
assert.equal(requests.filter(([url]) => url.pathname.startsWith("/v8/places/")).length, 2)
for (const [url, range] of requests) {
  assert.equal(url.origin, "https://data.geocodelm.cyrusnewday.com")
  assert.ok(range.startsWith("bytes="))
  assert.equal(url.search, "")
}
const [dc, paris] = await Promise.all([geocode("1600 Pennsylvania Avenue Northwest, Washington"), geocode("55 Rue du Faubourg Saint-Honoré, Paris")])
assert.equal(dc.lat, 38.8974687)
assert.equal(paris.lat, 48.8706312)
assert.equal((await geocode("35之1號 六合路, 屏東縣"))?.country, "TW")
assert.equal((await geocode("Rua Principal SN, Icatu"))?.lat, -2.7754438)
assert.equal((await geocode("18 Sørgåsvær, Herøy"))?.region, "Nordland")
assert.equal((await reverseGeocode(66.5843812, 12.2256812))?.name, "Selvær")
assert.equal(await reverseGeocode(0, 0), null)
for (const filters of [{ country: "CA" }, { countries: ["CA"] }, { near: { lat: 0, lng: 0 }, radiusKm: 1 },
  { bbox: [0, 0, 1, 1] }, { kinds: ["sight"] }, { minConfidence: 1 }]) {
  assert.equal((await geocode(query, filters))?.id.startsWith("address:") ?? false, false)
}
assert.equal((await geocode(query + ", Canada"))?.id.startsWith("address:") ?? false, false)
assert.equal((await geocode("10 downing street, london")).id, place.id)
assert.equal((await geocode("99999 Fake St, Sydney"))?.id.startsWith("address:") ?? false, false)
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
async function rpc(...args) {
  const response = await world.fetch(new Request("https://world.test/", { method: "POST", body: JSON.stringify(args) }))
  assert.equal(response.status, 200)
  return response.json()
}
assert.equal((await rpc("forward", "Tokyo")).country, "JP")
assert.equal((await rpc("inspect", "Londno")).exact, false)
assert.ok((await rpc("romanize", "Москваа", 3)).includes("moskvaa"))
assert.ok((await rpc("variants", "Muenchen", 3)).includes("munchen"))
assert.ok(keys.includes("build/br/${Object.keys(manifest.files).find(n => n.startsWith("world-"))}.bin"))
const { env } = await import("cloudflare:workers")
const moscow = await worker.geocode("Москваа")
assert.equal(moscow?.name, "Moscow")
env.WORLD = { fetch: (url, init) => world.fetch(new Request(url, init)) }
const split = worker.createGeocoder()
const start = keys.length
assert.deepEqual(await split.geocode("Москваа"), moscow)
assert.ok(!keys.slice(start).some(key => key.includes("world-model.bin")))
const before = keys.length
const override = worker.createGeocoder({ baseUrl: "https://example.test/", transport: "http",
  fetch: async url => new Response(await readFile(process.env.DIST + "/files" + url.pathname)) })
assert.equal((await override.suggest("Tokyo"))[0].name, "Tokyo")
assert.equal(keys.length, before)
`, [process.execPath], ["--conditions=workerd"])
  env.GEOCODELM_DATA = join(consumer, "country data #1")
  mkdirSync(join(env.GEOCODELM_DATA, "br"), { recursive: true })
  for (const name of [...countries, "IN-sights", "RU-sights", "US-sights"]) {
    const file = "br/" + name + ".bin"
    assert.equal(statSync(join(dist, "files", file)).size, manifest.files[name].br)
    symlinkSync(join(dist, "files", file), join(env.GEOCODELM_DATA, file))
  }
  check("country-packs", `
import { createGeocoder, geocode, geocodeBatch, reverseGeocode, suggest } from "@geocodelm/forward"
import { createGoogleCompat, createMapboxCompat } from "@geocodelm/forward/compat"
import { createMapLibreGeocoder } from "@geocodelm/forward/maplibre"
import { createLeafletGeocoder } from "@geocodelm/forward/leaflet"
const [sf] = await suggest("San Fr", { near: { lat: 37.8, lng: -122.4 }, radiusKm: 50 })
assert.deepEqual(sf.highlights, [[0, 6]])
assert.ok(sf.distanceKm < 50)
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
assert.equal(paris.landmarks[0].name, "Eiffel Tower")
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
import { createMapLibreGeocoder } from "@geocodelm/autocomplete/maplibre"
import { createLeafletGeocoder } from "@geocodelm/autocomplete/leaflet"
import { createReverseGeocoder, type Nearby } from "@geocodelm/reverse"
import { createGeocoder, type QueryInput, type StructuredQuery, type MatchCode, type MatchStatus, type Place } from "@geocodelm/forward"
import { createGoogleCompat, createMapboxCompat } from "@geocodelm/forward/compat"
import { createMapLibreGeocoder as createForwardMap } from "@geocodelm/forward/maplibre"
import { createLeafletGeocoder as createForwardLeaflet } from "@geocodelm/forward/leaflet"
const picker = createAutocomplete()
createMapLibreGeocoder(picker)
createLeafletGeocoder(undefined, picker)
const hits: Suggestion[] = await picker.suggest("San Fr", { near: { lat: 37.8, lng: -122.4 }, radiusKm: 50 })
const highlights: readonly (readonly [number, number])[] | undefined = hits[0].highlights
const reverse = createReverseGeocoder()
const point: Nearby | null = await reverse.reverseGeocode(35, 139)
const coords = new Float64Array([35, 139])
await reverse.reverseGeocodeBatch(coords)
await reverse.reverseGeocodeBatch(new Float32Array(coords))
await reverse.reverseGeocodeBatch({ lats: coords.subarray(0, 1), lngs: coords.subarray(1) })
await reverse.reverseGeocodeBatch([{ lat: 35, lng: 139 }] as const)
const sdk = createGeocoder({ r2: { get: async key => null }, r2Prefix: "v1" })
await sdk.suggest("Tokoy", { near: { lat: 35.69, lng: 139.69 }, radiusKm: 50 })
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
console.log(highlights, point?.timezone, results, status, zone)
`)
  const tsc = join(root, "node_modules/.bin/tsc")
  for (const flags of [[], ["--customConditions", "workerd"]]) {
    execFileSync(tsc, ["--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext", ...flags, ts],
      { cwd: consumer, stdio: "inherit" })
  }
  console.log("Consumer strict TypeScript passed for Node and workerd")
  const probe = resolve(root, "evals/runtime/workerd-isolate-mem.ts")
  for (const flags of [[], ["--world-service", "--assets=" + cdn]]) {
    execFileSync(process.execPath, [probe, dist, "--worker-only", "--smoke", ...flags], { stdio: "inherit" })
  }
  console.log("Single and split workspace Workers passed")
}

try {
  assert.equal(JSON.parse(readFileSync(join(dist, "package.json"), "utf8")).private, true)
  assert.equal(countries.length, 250)
  if (process.argv[2] === "--from-pack-dir") checkRelease(process.argv[3])
  else smoke()
} finally {
  rmSync(consumer, { recursive: true, force: true })
}
