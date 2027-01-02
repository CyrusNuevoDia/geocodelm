// node scripts/build.ts [world=models/world/ribbon-2mb] [reverse=models/reverse/5mb] [sights=models/landmarks/dist] [out=dist]
import { createRequire } from "node:module"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { brotliCompress, brotliDecompressSync, constants, gunzipSync, gzip } from "node:zlib"
import { joined, PR24_MAGIC } from "../models/landmarks/format.ts"

const option = (name: string, otherwise: string) => process.argv.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1) ?? otherwise
const here = resolve(import.meta.dirname, "..")
const out = resolve(option("out", "dist")), stage = `${out}.tmp-${process.pid}`
const sights = resolve(option("sights", "models/landmarks/dist"))
const world = resolve(option("world", "models/world/ribbon-2mb"), "dist")
const reverse = resolve(option("reverse", "models/reverse/5mb"), "dist")
const publicPackages = ["autocomplete", "forward", "reverse"]
const version: string = JSON.parse(readFileSync(join(here, "packages/forward/package.json"), "utf8")).version
const worldData = ["model.bin"]
const worldWasm: string[] = []
const mapData = ["map.bin"]
if (!["1mb", "2mb"].includes(basename(dirname(reverse)))) mapData.push("names.bin")
const mapWasm = ["map.wasm"]
const apart = ["IN", "RU", "US"]
// The sights builder trims these packs to leave room for sights. Three uninhabited territories have no sights.
const trimmed = ["CN", "DE", "FR", "ID", "IR", "MX", "PK", "TH"]
const hasSights = (code: string) => ![...apart, "BV", "HM", "UM"].includes(code)
const packPath = (code: string) => join(trimmed.includes(code) ? join(sights, "packs") : "models/countries/dist", code + ".bin")
const info = "datasets/geonames/countryInfo.txt"
const sources = new Map<string, string>([
  ["router", "models/router/dist/router.bin"],
  ...apart.map((c) => [c + "-sights", join(sights, "apart", c + ".bin")] as const),
  ...["index", "rare", "words"].map((f) => [f, join(sights, f + ".bin")] as const),
  ...worldData.map((f) => ["world-" + f, join(world, f)] as const),
  ...mapData.map((f) => ["reverse-" + f, join(reverse, f)] as const),
])
const wasmPath = (file: string) => join(reverse, file)

function preflight() {
  // Derive the inventory independently of the files on disk, so a missing country cannot silently disappear.
  const packs = existsSync(info) ? readFileSync(info, "utf8").split("\n").filter((l) => l && !l.startsWith("#"))
    .map((l) => l.split("\t")[0]).filter((c) => c !== "AN" && c !== "CS").sort() : []
  const inputs = [
    info, "datasets/geonames/cities500.txt", "datasets/geonames/admin1CodesASCII.txt", "datasets/geonames-all/allCountries.zip",
    join(world, "index.js"), join(reverse, "index.js"), ...mapWasm.map(wasmPath), ...sources.values(),
    ...packs.map((code) => `models/countries/dist/${code}.bin`), ...trimmed.map(packPath),
    ...packs.filter(hasSights).map((code) => join(sights, code + ".bin")),
  ]
  const missing = inputs.filter((file) => {
    const stat = statSync(file, { throwIfNoEntry: false })
    return !stat?.isFile() || !stat.size
  })
  if (missing.length) throw new Error(`Missing or empty build inputs:\n${missing.join("\n")}`)
  if (packs.length !== 250) throw new Error(`Expected 250 country packs from ${info}, got ${packs.length}`)
  return packs
}

const packs = preflight()
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
const brotli = promisify(brotliCompress), zip = promisify(gzip)
const path = (base: string, name: string, format = "") => join(base, "files", format, name + ".bin")

function country(code: string) {
  const pack = readFileSync(packPath(code))
  return hasSights(code) ? Buffer.from(joined(pack, readFileSync(join(sights, code + ".bin")))) : pack
}

async function compress(name: string, raw: Buffer) {
  // A cache is just an optimization. Verify both encodings against this build's input, even without a manifest.
  try {
    const br = readFileSync(path(out, name, "br")), gz = readFileSync(path(out, name, "gz"))
    if (gunzipSync(gz).equals(raw) && brotliDecompressSync(br).equals(raw)) return { br, gz }
  } catch {
    // A cold build or a damaged cache entry.
  }
  const [br, gz] = await Promise.all([
    brotli(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }),
    zip(raw, { level: 9 }),
  ])
  return { br, gz }
}

type Asset = { raw: number; br: number; gz: number; sha256: string }
async function writeData() {
  execFileSync(process.execPath, [join(here, "models/autocomplete/build.ts"), `out=${join(stage, "cities.bin")}`, `sights=${sights}`], { stdio: "inherit" })
  for (const name of ["cities", "suggest"]) sources.set(name, join(stage, name + ".bin"))
  // Restored fixture archives can contain an older index. Recompile it from
  // their country files without mutating the supplied sights directory.
  if (readFileSync(sources.get("rare")!).readUInt32LE(0) !== PR24_MAGIC) {
    const rare = path(stage, "rare")
    execFileSync(process.execPath, [join(here, "models/landmarks/build/rare-index.ts"), `dir=${sights}`, `cities=${sources.get("cities")}`, `out=${rare}`], { stdio: "inherit" })
    sources.set("rare", rare)
  }
  const names = [...packs, ...sources.keys()].sort()
  const files: Record<string, Asset> = {}
  let next = 0
  async function write() {
    while (next < names.length) {
      const name = names[next++], file = sources.get(name)
      const raw = file ? readFileSync(file) : country(name)
      const { br, gz } = await compress(name, raw)
      writeFileSync(path(stage, name), raw)
      writeFileSync(path(stage, name, "br"), br)
      writeFileSync(path(stage, name, "gz"), gz)
      files[name] = { raw: raw.length, br: br.length, gz: gz.length, sha256: sha256(raw) }
    }
  }
  // Bound both the resident input buffers and concurrent brotli workspaces on cold builds.
  const results = await Promise.allSettled(Array.from({ length: 12 }, write))
  for (const result of results) if (result.status === "rejected") throw result.reason
  for (const file of mapWasm) copyFileSync(wasmPath(file), join(stage, "files/wasm", file))
  // The SDK injects the bytes. Drop open() so bundlers don't resolve its sibling ./model.bin.
  bundle("world.js", `export { create } from ${JSON.stringify(join(world, "index.js"))}`)
  copyFileSync(join(reverse, "index.js"), join(stage, "reverse.js"))
  return Object.fromEntries(names.map((name) => [name, files[name]]))
}

function bundle(name: string, source: string) {
  bundleEntries(dirname(join(stage, name)), { [basename(name)]: source })
}

function bundleEntries(dir: string, sources: Record<string, string>) {
  mkdirSync(dir, { recursive: true })
  const entries = Object.entries(sources).map(([name, source]) => {
    const entry = join(dir, basename(name, ".js") + ".ts")
    writeFileSync(entry, source)
    return entry
  })
  const split = entries.length > 1
  execFileSync("bun", ["build", ...entries, "--target=browser", "--format=esm", "--minify",
    ...["geocodelm/*", "@geocodelm/*", "*.wasm", "*.bin", "node:*", "cloudflare:*"].map((e) => `--external=${e}`),
    ...(split ? ["--splitting", "--chunk-naming=chunk-[hash].[ext]"] : []), `--outdir=${dir}`],
    { stdio: ["ignore", "ignore", "inherit"] })
  for (const entry of entries) unlinkSync(entry)
  // Keep the engine modules external to avoid eagerly loading them into the browser.
  for (const name of split ? readdirSync(dir).filter(n => n.endsWith(".js")) : Object.keys(sources)) {
    const file = join(dir, name)
    const code = readFileSync(file, "utf8").replace(/(["'`])geocodelm\/([\w./-]+)\1/g, '"./$2"')
    writeFileSync(file, code)
  }
}

function entries(files: Record<string, Asset>, buildId: string) {
  const names = Object.keys(files)
  // Bundlers only include assets referenced by literal new URL expressions.
  const paths = [...names.flatMap((n) => [`br/${n}.bin`, `gz/${n}.bin`, `${n}.bin`]), ...mapWasm.map((f) => "wasm/" + f)]
  const browser = (paths: string[]) => `
const urls = {
${paths.map((p) => `  "${p}": () => new URL("./files/${p}", import.meta.url),`).join("\n")}
}
const locate = (path) => urls[path]?.()
const keep = (work) => work
const defaultBudget = import.meta.url.startsWith("file:") && globalThis.process?.versions?.node ? 1.6e9 : 250e6
`
  const workerAssets = (imports: string[]) => `
import { env, waitUntil } from "cloudflare:workers"
${imports.map((f, i) => `import wasm${i} from "geocodelm/files/wasm/${f}"`).join("\n")}
const modules = { ${imports.map((f, i) => `"${f}": wasm${i}`).join(", ")} }
function locate(path) {
  const from = env.GEOCODELM
  return new URL(path, typeof from === "string" ? new URL(from.replace(/\\/?$/, "/"), "https://geocodelm/") : "https://geocodelm/")
}
function workerConfig(config) {
  if (config.baseUrl || config.r2 || !env.GEOCODELM_R2) return config
  return { ...config, r2: env.GEOCODELM_R2, r2Prefix: config.r2Prefix ?? env.GEOCODELM_R2_PREFIX }
}
function hostFetch(url) {
  const from = env.GEOCODELM ?? env.GEOCODELM_FALLBACK
  if (!from) throw new Error("Set GEOCODELM to an assets binding or the URL of geocodelm/files")
  if (typeof from !== "string") return from.fetch(url)
  return from.startsWith("/") ? env.ASSETS.fetch(url) : fetch(url)
}
// Keep a shared transfer alive if the request that started it ends first.
const keep = (work) => (waitUntil(work.catch(() => {})), work)
`
  bundle("world-worker.js", `
${workerAssets(worldWasm)}
import { create } from "geocodelm/world.js"
import { assetReader } from "${here}/packages/core/src/assets.ts"
let model
async function loadWorld() {
  const reader = assetReader(workerConfig(env.GEOCODELM_R2 ? {} : { transport: "http" }), "${buildId}", { "world-model.bin": ${files["world-model.bin"].raw} }, { locate, hostFetch })
  return create({ "model.bin": await reader.read("world-model.bin") })
}
export default {
  async fetch(request) {
    if (request.method !== "POST") return new Response(null, { status: 405 })
    const args = await request.json().catch(() => null)
    if (!Array.isArray(args) || !["forward", "inspect", "romanize", "variants"].includes(args[0]) ||
        typeof args[1] !== "string" || (args[2] !== undefined && (!Number.isSafeInteger(args[2]) || args[2] < 1)))
      return new Response(null, { status: 400 })
    model ??= keep(loadWorld().catch(error => {
      model = undefined
      throw error
    }))
    const [method, text, limit] = args
    return Response.json((await model)[method](text, limit))
  }
}
`)
  const sizes = (keys: string[]) => JSON.stringify(Object.fromEntries(keys.map(n => [n, files[n].raw])))
  const core = names.filter(n => !/^(?:[A-Z]{2}(?:-sights)?$|reverse-)/.test(n))
  const scopedPaths = (keys: string[], modules: string[]) => [
    ...keys.map(n => "br/" + n + ".bin"), ...modules.map(f => "wasm/" + f),
  ]
  bundle("packages/autocomplete/index.js", `
import { connectAutocomplete } from "${here}/packages/autocomplete/src/index.ts"
import { assetReader } from "${here}/packages/core/src/assets.ts"
${browser(["br/suggest.bin"])}
const loadPicker = () => import("geocodelm/addresses.js")
export function createAutocomplete(config = {}) {
  const reader = assetReader(config, "${buildId}", ${sizes(["suggest"])}, { locate, brotliOnly: true, unpack: async bytes => (await loadPicker()).unpack(bytes) })
  const picker = config.baseUrl || config.r2 || config.fetch ? undefined : loadPicker
  return connectAutocomplete(() => reader.read("suggest"), reader.clear, picker)
}
export const { suggest, preload, clearCache } = createAutocomplete()
`)

  const client = `
import { addresses } from "${here}/packages/core/src/addresses.ts"
const loadAddresses = () => import("geocodelm/addresses.js")
const unpack = async bytes => (await loadAddresses()).unpack(bytes)
`
  // A configured Worker already owns its map. The optional static files on
  // a public Worker only cover place queries and the offline fallback.
  const workerAddresses = "env.GEOCODELM || env.GEOCODELM_R2 || env.WORLD ? undefined : addresses(config, loadAddresses)"
  const forward: Record<string, string> = {}, reverse: Record<string, string> = {}
  for (const isWorker of [false, true]) {
    const entry = isWorker ? "worker.js" : "index.js"
    const host = isWorker ? "locate, hostFetch" : "locate"
    const engine = `
async function engine(reader, module, prefix, data, wasm) {
  const [code, entries] = await Promise.all([module, Promise.all([...data, ...wasm].map(async (name) =>
    [name, name.endsWith(".wasm") ? ${isWorker ? "modules[name]" : "await reader.wasm(name)"} : await reader.read(prefix + "-" + name)]))])
  const engine = await code.create(Object.fromEntries(entries))
  // The reverse engine copies both streams into WASM. Release the downloads before GC.
  if (prefix === "reverse") for (const [, bytes] of entries) if (bytes instanceof ArrayBuffer) bytes.transfer?.(0)
  return engine
}
`
    const openMap = `keep(engine(reader, import("geocodelm/reverse.js"), "reverse", ${JSON.stringify(mapData)}, ${JSON.stringify(mapWasm)}))`
    const reverseNames = mapData.map(f => "reverse-" + f)
    reverse[entry] = `
${client}
import { createReverseGeocoder as create } from "${here}/packages/reverse/src/index.ts"
import { assetReader } from "${here}/packages/core/src/assets.ts"
${isWorker ? workerAssets(mapWasm) : browser(scopedPaths(reverseNames, mapWasm))}
${engine}
function assets(config) {
  return assetReader(${isWorker ? "workerConfig(config)" : "config"}, "${buildId}", ${sizes(reverseNames)}, { ${host}, brotliOnly: true, unpack })
}
// The forward peer uses the same map with its own landmark hooks and LRU.
export function openMap(config) {
  const reader = assets(config)
  return ${openMap}
}
export function createReverseGeocoder(config = {}) {
  const reader = assets(config)
  return create(() => ${openMap}, reader.clear, ${isWorker ? workerAddresses : "addresses(config, loadAddresses)"})
}
export const { reverseGeocode, reverseGeocodeBatch, preload, clearCache } = createReverseGeocoder()
`
    for (const scoped of [false, true]) {
      const worker = `
${workerAssets(scoped ? worldWasm : mapWasm)}
async function worldLookup(request) {
  const response = await env.WORLD.fetch("http://world/", { method: "POST", body: JSON.stringify(request) })
  if (!response.ok) throw new Error("WORLD answered " + response.status)
  return response.json()
}
`
      const localData = scoped && !isWorker
      const source = `
${scoped ? client : ""}
import { createSDK } from "${here}/packages/forward/src/index.ts"
import { assetReader } from "${here}/packages/core/src/assets.ts"
${isWorker ? worker : browser(scoped ? scopedPaths(core, worldWasm) : paths)}
${engine}
const countries = ${JSON.stringify(packs)}
const apart = ${JSON.stringify(apart)}
const sizes = ${sizes(names.filter(n => !scoped || !n.startsWith("reverse-")))}
${scoped ? `
async function peerMap(config) {
  const { openMap } = await import("@geocodelm/reverse").catch(cause => {
    throw new Error("Reverse lookups require @geocodelm/reverse", { cause })
  })
  return openMap(config)
}
` : ""}
function instance(config) {
  ${isWorker ? 'config = workerConfig(config); if (env.WORLD && !config.r2) config = { transport: "http", ...config }' : ""}
  ${localData ? `const directory = import.meta.url.startsWith("file:") && globalThis.process?.env?.GEOCODELM_DATA
  async function fallbackLocate(path) {
    if (!directory) return null
    const { pathToFileURL } = await import("node:url")
    return pathToFileURL(directory + "/" + path)
  }` : ""}
  const reader = assetReader(config, "${buildId}", sizes, { ${host}, brotliOnly: ${scoped}${scoped ? ", unpack" : ""}${localData ? ", fallbackLocate" : ""} })
  return createSDK({
    countries: ${scoped ? "config.r2 || config.baseUrl || " + (isWorker ? "env.GEOCODELM || env.WORLD" : "directory") + " ? countries : []" : "countries"},
    ${scoped ? "addresses: " + (isWorker ? workerAddresses : "directory ? undefined : addresses(config, loadAddresses)") + "," : ""}
    apart, sizes, clear: reader.clear, read: name => keep(reader.read(name)),
    ${isWorker ? "worldLookup: env.WORLD ? worldLookup : undefined," : ""}
    world: () => keep(engine(reader, import("geocodelm/world.js"), "world", ${JSON.stringify(worldData)}, ${JSON.stringify(worldWasm)})),
    reverse: () => ${scoped ? "keep(peerMap(config))" : openMap},
  }, config, ${isWorker ? "env.WORLD ? 0 : Math.min(20e6, config.cacheBytes ?? 20e6)" : "config.cacheBytes ?? defaultBudget"})
}
export function createGeocoder(config = {}) {
  const { open, ...sdk } = instance(config)
  return sdk
}
const joined = instance({})
export const { geocode, candidates, suggest, geocodeBatch, reverseGeocode, reverseGeocodeBatch, preload, clearCache } = joined
${isWorker || scoped ? "" : "export const open = () => joined.open(countries)"}
`
      if (scoped) forward[entry] = source
      else bundle(entry, source)
    }
  }
  bundleEntries(join(stage, "packages/forward"), forward)
  bundleEntries(join(stage, "packages/reverse"), reverse)
  const reader = join(stage, "packages/forward/addresses.js")
  execFileSync("node", ["scripts/build-addresses.mjs", reader], { stdio: "inherit" })
  copyFileSync(reader, join(stage, "packages/reverse/addresses.js"))
  execFileSync("node", ["scripts/build-addresses.mjs", join(stage, "packages/autocomplete/addresses.js"), "suggest.mjs"], { stdio: "inherit" })
}

function metadata() {
  const requireFrom = createRequire(import.meta.url).resolve("buffer/")
  const shared = readFileSync(join(here, "packages/core/src/types.d.ts"), "utf8")
  writeFileSync(join(stage, "worker.d.ts"), shared)
  writeFileSync(join(stage, "index.d.ts"), shared + "\nexport function open(): Promise<Scorer>\n")
  const pkg = {
    name: "geocodelm", private: true, version, type: "module", description: "Local geocoding, autocomplete and reverse geocoding for browsers, Node and Workers",
    types: "./index.d.ts", sideEffects: false,
    exports: {
      ".": { workerd: { types: "./worker.d.ts", default: "./worker.js" }, types: "./index.d.ts", default: "./index.js" },
      "./world-worker": "./world-worker.js",
      "./files/*": "./files/*", "./manifest.json": "./manifest.json",
    },
  }
  writeFileSync(join(stage, "package.json"), JSON.stringify(pkg, null, 2) + "\n")
  writeFileSync(join(stage, "NOTICE"), [
    "Place names from GeoNames (https://www.geonames.org/), CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).",
    "Sights from Wikidata and QRank, CC0.",
    "Addresses © OpenStreetMap contributors, ODbL. https://data.geocodelm.cyrusnewday.com/v1/NOTICE.txt",
    "Tiled geographic metadata and attribution: https://data.geocodelm.cyrusnewday.com/v8/NOTICE.txt",
    ...["fzstd", "buffer", "base64-js", "ieee754"].map(name => {
      const file = createRequire(requireFrom).resolve(name === "buffer" ? "buffer/" : name)
      return name + "\n" + readFileSync(join(dirname(file), name === "fzstd" ? "../LICENSE" : "LICENSE"), "utf8")
    }),
    "Brotli decoder © 2013 Google Inc. Bundled and minified from brotli/decompress.",
    readFileSync("node_modules/typescript/LICENSE.txt", "utf8").split("END OF TERMS AND CONDITIONS")[0] + "END OF TERMS AND CONDITIONS",
    "Reverse borders from Overture Maps Foundation, including © OpenStreetMap contributors, ODbL (https://opendatacommons.org/licenses/odbl/).",
  ].join("\n") + "\n")
}

async function verify() {
  const manifest: { files: Record<string, Asset>; wasm: string[] } = JSON.parse(readFileSync(join(stage, "manifest.json"), "utf8"))
  for (const [name, sizes] of Object.entries(manifest.files)) {
    const raw = readFileSync(path(stage, name)), br = readFileSync(path(stage, name, "br")), gz = readFileSync(path(stage, name, "gz"))
    if (raw.length !== sizes.raw || br.length !== sizes.br || gz.length !== sizes.gz || sha256(raw) !== sizes.sha256 ||
        !brotliDecompressSync(br).equals(raw) || !gunzipSync(gz).equals(raw)) throw new Error(`Failed to verify ${name}`)
  }
  for (const file of manifest.wasm) {
    const bytes = readFileSync(join(stage, "files/wasm", file))
    if (!bytes.equals(readFileSync(wasmPath(file))) || !WebAssembly.validate(bytes)) throw new Error(`Failed to verify ${file}`)
  }
  if (manifest.files.suggest.br > 620_000) throw new Error(`suggest.bin exceeds 620 KB (${manifest.files.suggest.br} bytes)`)
  const pkg = JSON.parse(readFileSync(join(stage, "package.json"), "utf8"))
  if (pkg.exports["./world-worker"] !== "./world-worker.js" || !statSync(join(stage, "world-worker.js")).size)
    throw new Error("Missing WORLD worker")
  if (pkg.bin?.geocodelm !== "./cli.js" || !(statSync(join(stage, "cli.js")).mode & 0o111)) throw new Error("Missing CLI")
  for (const name of ["maplibre", "leaflet"]) {
    const entry = pkg.exports["./" + name]
    if (entry?.default !== `./${name}.js` || entry.types !== `./${name}.d.ts` ||
        !statSync(join(stage, entry.types)).size) throw new Error("Missing adapter: " + name)
    await import(pathToFileURL(join(stage, entry.default)).href)
  }
  if (!pkg.private) throw new Error("The unified workspace must stay private")
  for (const name of publicPackages) {
    const dir = join(stage, "packages", name)
    const metadata = JSON.parse(readFileSync(join(here, "packages", name, "package.json"), "utf8"))
    if (metadata.name !== "@geocodelm/" + name || metadata.private || metadata.version !== version) throw new Error("Invalid scoped package: " + name)
    await import(pathToFileURL(join(dir, "index.js")).href)
  }
  const sdk = await import(pathToFileURL(join(stage, "index.js")).href)
  if (typeof sdk.open !== "function" || (await sdk.geocode("Eiffel Tower"))?.country !== "FR" ||
      !(await sdk.suggest("San Fr")).some((s: { name: string }) => s.name === "San Francisco") ||
      (await sdk.reverseGeocode(48.8584, 2.2945))?.country !== "FR" ||
      (await sdk.reverseGeocodeBatch([{ lat: 48.8584, lng: 2.2945 }]))[0]?.country !== "FR") throw new Error("Staged SDK smoke check failed")
}

// A pair of ordinary renames leaves a gap for readers and can lose dist on interruption.
// Node's rename cannot exchange nonempty directories. Ask the OS to swap them in one operation.
function publish(stage: string, out: string) {
  if (!existsSync(out)) return renameSync(stage, out)
  execFileSync("python3", ["-c", `
import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
a, b = map(os.fsencode, sys.argv[1:])
if sys.platform == "darwin":
    result = libc.renamex_np(a, b, 2)  # RENAME_SWAP
else:
    result = libc.renameat2(-100, a, -100, b, 2)  # AT_FDCWD, RENAME_EXCHANGE
if result != 0:
    raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))
`, stage, out])
}

mkdirSync(dirname(out), { recursive: true })
mkdirSync(stage)
try {
  for (const folder of ["br", "gz", "wasm"]) mkdirSync(join(stage, "files", folder), { recursive: true })
  const files = await writeData()
  const buildId = sha256(JSON.stringify([version, files, mapWasm.map((f) => sha256(readFileSync(wasmPath(f))))])).slice(0, 24)
  const manifest = { version, buildId, createdAt: new Date().toISOString(), files, wasm: mapWasm }
  writeFileSync(join(stage, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n")
  writeFileSync(join(stage, "sizes.json"), JSON.stringify(files))
  entries(files, buildId)
  metadata()
  // The world scorer always appends dist/index.js, including when given the built directory.
  mkdirSync(join(stage, "dist"))
  writeFileSync(join(stage, "dist/index.js"), 'export * from "../index.js"\n')
  execFileSync(process.execPath, [join(here, "scripts/package-extras.ts"), stage], { stdio: "inherit" })
  await verify()
  // An explicit output directory is an isolated build, independent of the local workspaces.
  if (out === join(here, "dist")) {
    for (const name of publicPackages) {
      const dir = join(stage, "packages", name)
      publish(dir, join(here, "packages", name, "dist"))
    }
    rmSync(join(stage, "packages"), { recursive: true })
  }
  publish(stage, out)
  const sum = (field: "raw" | "br" | "gz") => Object.values(files).reduce((total, f) => total + f[field], 0)
  console.log(`Verified ${Object.keys(files).length} assets (${packs.length} packs, ${apart.length} separate sights) and ${mapWasm.length} WASM modules. Build ${buildId} → ${out}`)
  console.log(`Bytes: ${sum("raw")} raw, ${sum("br")} brotli, ${sum("gz")} gzip. suggest.bin: ${files.suggest.raw} raw, ${files.suggest.br} brotli, ${files.suggest.gz} gzip.`)
} finally {
  // On success this is the previous build. On failure it is the incomplete staging directory.
  rmSync(stage, { force: true, recursive: true })
}
