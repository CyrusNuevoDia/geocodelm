// node packs/join/build/package-extras.ts <dist-dir>
import { execFileSync } from "node:child_process"
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

if (process.argv.length !== 3) throw new Error("Usage: node package-extras.ts <dist-dir>")
const dist = resolve(process.argv[2])
const root = fileURLToPath(new URL("../", import.meta.url))
const repoRoot = resolve(root, "../..")
const manifest = join(dist, "package.json")
const pkg = JSON.parse(readFileSync(manifest, "utf8"))
const picker = ["geojson", "maplibre", "leaflet", "combobox"]
const forwardAdapters = [...picker, "compat"]

const MIT_LICENSE = `MIT License

Copyright (c) 2026 geocodelm contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

function bundle(entry: string, name: string, dir = dist, flags: string[] = []) {
  const cli = name === "cli"
  const output = join(dir, name + ".js")
  execFileSync("bun", ["build", entry, "--format=esm", cli ? "--target=node" : "--target=browser",
    "--external=geocodelm", "--external=*/index.js", "--external=node:*", ...flags, "--outfile=" + output],
    { cwd: root, stdio: ["ignore", "ignore", "inherit"] })
  // Let the consumer's workerd condition select the Worker entry for lazy adapter imports.
  const sdk = dir === join(dist, "packages/forward") && !cli ? "@geocodelm/forward" : "./index.js"
  const code = readFileSync(output, "utf8")
    .replace(/(\bfrom\s*|\bimport\s*\(?\s*)["'](?:geocodelm|(?:\.\.?\/)+(?:dist\/)?index\.js)["']/g, `$1"${sdk}"`)
  writeFileSync(output, cli ? "#!/usr/bin/env node\n" + code.replace(/^#!.*\n/, "") : code)
  if (cli) chmodSync(output, 0o755)
}

// Keep the public types above the functions and explicit return types on each
// signature. This lets the Node + Bun build ship declarations without tsc.
function declarations(entry: string) {
  const source = readFileSync(entry, "utf8")
  const header = source.slice(0, source.indexOf("export function "))
    .replace(/^import \{.*\n/gm, "")
    .replaceAll("../dist/index.js", "./index.js").replaceAll("./geojson.ts", "./geojson.js")
  const signatures = source.match(/^export function .+$/gm) ?? []
  const overloads = signatures.filter(line => !line.endsWith(" {"))
  if (!signatures.length) throw new Error("Missing adapter signatures in " + entry)
  return header + (overloads.length ? overloads : signatures).map(line =>
    line.replace(/ \{$/, "")
  ).join("\n") + "\n"
}

for (const name of [...forwardAdapters, "telemetry"]) {
  const entry = join(root, "adapters", name + ".ts")
  bundle(entry, name)
  writeFileSync(join(dist, name + ".d.ts"), declarations(entry))
  pkg.exports["./" + name] = { types: "./" + name + ".d.ts", default: "./" + name + ".js" }
}

if (existsSync(join(dist, "world-worker.js")) || pkg.exports?.["./world-worker"]) {
  pkg.exports["./world-worker"] ??= "./world-worker.js"
}

const cli = join(root, "cli/index.ts")
if (existsSync(cli)) {
  bundle(cli, "cli")
  pkg.bin = { geocodelm: "./cli.js" }
}

writeFileSync(join(dist, "LICENSE"), MIT_LICENSE)
const readme = join(repoRoot, "README.md")
if (existsSync(readme)) copyFileSync(readme, join(dist, "README.md"))

pkg.license = "MIT"
pkg.keywords = [...new Set([...(pkg.keywords ?? []), "geocoding", "reverse-geocoding", "autocomplete", "geojson", "maplibre", "leaflet", "offline"])]
pkg.private = true
pkg.files = [
  "suggest.bin",
  "*.js",
  "*.d.ts",
  "files/br/*",
  "files/gz/*",
  "files/wasm/*",
  "package.json",
  "manifest.json",
  "LICENSE",
  "NOTICE",
  "README.md",
]
for (const peer of ["@maplibre/maplibre-gl-geocoder", "leaflet"]) {
  pkg.peerDependencies ??= {}
  pkg.peerDependenciesMeta ??= {}
  pkg.peerDependencies[peer] ??= "*"
  pkg.peerDependenciesMeta[peer] = { optional: true }
}
writeFileSync(manifest, JSON.stringify(pkg, null, 2) + "\n")

// A partial workspace (e.g. an adapter-only build) doesn't have the scoped bundles.
if (existsSync(join(dist, "packages/forward/index.js"))) packages()

type Sizes = { raw: number; br: number; gz: number; sha256: string }

function packages() {
  const inventory: { version: string; buildId: string; files: Record<string, Sizes>; wasm: string[] } =
    JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"))
  const { files, version, buildId } = inventory
  const names = Object.keys(files)
  const country = names.filter(n => /^[A-Z]{2}(-sights)?$/.test(n))
  const reverse = names.filter(n => n.startsWith("reverse-"))
  const forward = names.filter(n => !country.includes(n) && !reverse.includes(n))
  const types = readFileSync(join(dist, "worker.d.ts"), "utf8")
  const shared = types.split("export type GeocoderConfig =")[0]
  const assetTypes = shared.slice(shared.indexOf("export type AssetConfig"))
  const reverseTypes = shared.slice(0, shared.indexOf("\n}", shared.indexOf("export type Nearby =")) + 2) + "\n"
  const mapPeers = ["@maplibre/maplibre-gl-geocoder", "leaflet"]
  const entry = { types: "./index.d.ts", default: "./index.js" }
  const worker = { workerd: { types: "./worker.d.ts", default: "./worker.js" }, ...entry }
  const subpaths = (names: string[]) => Object.fromEntries(names.map(n => ["./" + n, pkg.exports["./" + n]]))

  function create(name: string, description: string, assets: string[], wasm: string[], extra: string[],
    exports: Record<string, unknown>, peers: string[] = []) {
    const dir = join(dist, "packages", name)
    for (const file of ["LICENSE", "NOTICE", "README.md", ...extra,
      ...assets.map(n => "files/br/" + n + ".bin"), ...wasm.map(n => "files/wasm/" + n)]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      copyFileSync(join(dist, file), join(dir, file))
    }
    const metadata = {
      name: "@geocodelm/" + name, version, description, type: "module", license: "MIT", sideEffects: false,
      types: entry.types, exports: { ...exports, "./package.json": "./package.json", "./files/*": "./files/*" },
      publishConfig: { access: "public" },
      ...(name === "forward" && { bin: pkg.bin }),
      ...(peers.length && {
        peerDependencies: Object.fromEntries(peers.map(peer => [peer, "*"])),
        peerDependenciesMeta: Object.fromEntries(peers.map(peer => [peer, { optional: true }])),
      }),
    }
    writeFileSync(join(dir, "package.json"), JSON.stringify(metadata, null, 2) + "\n")
    return dir
  }

  const data = create("data", "Offline country packs for @geocodelm/forward", country, [], [],
    { ".": entry, "./manifest.json": "./manifest.json" })
  const packs = Object.fromEntries(country.map(name => {
    const { raw, br, sha256 } = files[name]
    return [name, { raw, br, sha256 }]
  }))
  writeFileSync(join(data, "manifest.json"), JSON.stringify({ version, buildId, files: packs }, null, 2) + "\n")
  writeFileSync(join(data, "index.js"), `import manifest from "./manifest.json" with { type: "json" }
export { manifest }
export const countries = Object.keys(manifest.files).filter(name => name.length === 2)
export const filesUrl = new URL("./files/", import.meta.url)
`)
  writeFileSync(join(data, "index.d.ts"), `export const countries: readonly string[]
export const filesUrl: URL
export const manifest: { version: string; buildId: string; files: Record<string, { raw: number; br: number; sha256: string }> }
`)

  const map = create("reverse", "Offline reverse geocoding with IANA time zones", reverse, ["map.wasm"],
    ["reverse.js", "telemetry.js", "telemetry.d.ts"], { ".": worker, ...subpaths(["telemetry"]) })
  const mapTypes = reverseTypes + assetTypes + `
export type ReverseGeocoder = {
  reverseGeocode(lat: number, lng: number, options?: Pick<ReverseOptions, "language" | "signal">): Promise<Nearby | null>
  reverseGeocodeBatch(points: Float64Array | Float32Array | { lats: ArrayLike<number>; lngs: ArrayLike<number> } | readonly { lat: number; lng: number }[], options?: Pick<ReverseOptions, "language" | "signal">): Promise<(Nearby | null)[]>
  preload(options?: Pick<ReverseOptions, "signal">): Promise<void>
  clearCache(): Promise<void>
}
export function createReverseGeocoder(config?: AssetConfig): ReverseGeocoder
export const reverseGeocode: ReverseGeocoder["reverseGeocode"]
export const reverseGeocodeBatch: ReverseGeocoder["reverseGeocodeBatch"]
export const preload: ReverseGeocoder["preload"]
export const clearCache: ReverseGeocoder["clearCache"]
`
  for (const file of ["index.d.ts", "worker.d.ts"]) writeFileSync(join(map, file), mapTypes)

  const suggest = create("autocomplete", "Offline global place suggestions for location pickers", ["suggest"], [],
    ["geojson.js", "combobox.js", ...picker.map(n => n + ".d.ts")], { ".": entry, ...subpaths(picker) }, mapPeers)
  writeFileSync(join(suggest, "index.d.ts"), shared + `
export type GeocoderConfig = AssetConfig
export type Autocomplete = {
  suggest(prefix: string, options?: Omit<SuggestOptions, "loadPacks">): Promise<Suggestion[]>
  preload(options?: Pick<Options, "signal">): Promise<void>
  clearCache(): Promise<void>
}
export type Geocoder = Autocomplete
export function createAutocomplete(config?: AssetConfig): Autocomplete
export const suggest: Autocomplete["suggest"]
export const preload: Autocomplete["preload"]
export const clearCache: Autocomplete["clearCache"]
`)
  for (const name of ["leaflet", "maplibre"]) pickerAdapter(suggest, name)

  const sdk = create("forward", "Forward geocoding, structured batch enrichment and global place search",
    forward, inventory.wasm.filter(f => f !== "map.wasm"),
    ["world.js", "world-worker.js", ...forwardAdapters.map(n => n + ".d.ts")],
    { ".": worker, "./world-worker": "./world-worker.js", ...subpaths(forwardAdapters) },
    ["@geocodelm/data", "@geocodelm/reverse", ...mapPeers])
  for (const name of forwardAdapters) bundle(join(root, "adapters", name + ".ts"), name, sdk)
  for (const file of ["index.d.ts", "worker.d.ts"]) writeFileSync(join(sdk, file), types.split("/** Node scorer")[0])
  const sizes = Object.fromEntries(names.map(n => {
    const { raw, br, gz } = files[n]
    return [n, { raw, br, gz }]
  }))
  bundle(cli, "cli", sdk, ["--define=BUILD_MANIFEST:" + JSON.stringify({ version, buildId, files: sizes })])
}

// Map widgets use their forward method to commit a prefix. This package only owns suggestions.
function pickerAdapter(dir: string, name: string) {
  const leaflet = name === "leaflet"
  const factory = leaflet ? "createLeafletGeocoder" : "createMapLibreGeocoder"
  const entry = join(dir, name + ".ts")
  writeFileSync(entry, `import { ${factory} as adapter } from "${root}/adapters/${name}.ts"
import { createAutocomplete } from "./index.js"
export function ${factory}(${leaflet ? "L, " : ""}source, options) {
  const { suggest } = source?.suggest ? source : createAutocomplete(source)
  return adapter(${leaflet ? "L, " : ""}{ suggest, candidates: suggest, reverseGeocode: async () => null }, options)
}
`)
  bundle(entry, name, dir, ["--minify"])
  unlinkSync(entry)
}
