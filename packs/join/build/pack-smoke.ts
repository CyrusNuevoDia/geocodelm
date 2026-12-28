// node packs/join/build/pack-smoke.ts
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const distSrc = join(root, "dist")
const extrasScript = join(root, "build/package-extras.ts")
const pid = process.pid
const stageDir = `/tmp/geocodelm-pack-smoke-${pid}`
const consumerDir = `/tmp/geocodelm-pack-consumer-${pid}`

function which(cmd: string): string | null {
  try {
    return execFileSync("which", [cmd], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null
  } catch {
    return null
  }
}

try {
  // 1. Copy packs/join/dist to staging dir and run package-extras.ts.
  cpSync(distSrc, stageDir, { recursive: true })
  execFileSync(process.execPath, [extrasScript, stageDir], { stdio: "inherit" })

  // Verify staged metadata & files before packing.
  const stagedPkg = JSON.parse(readFileSync(join(stageDir, "package.json"), "utf8"))
  for (const subpath of [".", "./geojson", "./maplibre", "./leaflet", "./compat", "./world-worker", "./files/*", "./manifest.json"]) {
    assert.ok(stagedPkg.exports[subpath], `Missing export ${subpath}`)
  }
  for (const requiredFile of ["LICENSE", "NOTICE", "README.md", "world-worker.js", "compat.js", "compat.d.ts", "cli.js"]) {
    assert.ok(existsSync(join(stageDir, requiredFile)), `Missing staged file ${requiredFile}`)
  }

  // 2. Run real `npm pack` to produce the tarball.
  const packOut = execFileSync("npm", ["pack", "--json"], { cwd: stageDir, encoding: "utf8" })
  const [packInfo] = JSON.parse(packOut) as [{ filename: string; size: number; unpackedSize: number; entryCount: number }]
  const tgzPath = join(stageDir, packInfo.filename)
  const tgzBytes = statSync(tgzPath).size
  const tarEntries = execFileSync("tar", ["-tzf", tgzPath], { encoding: "utf8" }).trim().split("\n")
  for (const required of [
    "package/package.json",
    "package/index.js",
    "package/index.d.ts",
    "package/worker.js",
    "package/worker.d.ts",
    "package/world-worker.js",
    "package/compat.js",
    "package/compat.d.ts",
    "package/geojson.js",
    "package/maplibre.js",
    "package/leaflet.js",
    "package/cli.js",
    "package/manifest.json",
    "package/LICENSE",
    "package/NOTICE",
    "package/README.md",
  ]) {
    assert.ok(tarEntries.includes(required), `Missing from tarball: ${required}`)
  }

  console.log(`Tarball: ${packInfo.filename} · ${(tgzBytes / 1e6).toFixed(2)} MB (${tgzBytes} bytes) · ${tarEntries.length} files (${(packInfo.unpackedSize / 1e6).toFixed(2)} MB unpacked)`)

  // 3. Install the tarball into a clean /tmp consumer project with zero network access.
  mkdirSync(consumerDir, { recursive: true })
  writeFileSync(join(consumerDir, "package.json"), JSON.stringify({
    name: "geocodelm-smoke-consumer",
    private: true,
    type: "module",
  }, null, 2) + "\n")

  execFileSync("npm", ["install", "--offline", "--no-audit", "--no-fund", tgzPath], {
    cwd: consumerDir,
    stdio: ["ignore", "pipe", "inherit"],
  })

  // 4. Verify ESM imports of every subpath return real results.
  const consumerEsm = join(consumerDir, "check-esm.mjs")
  writeFileSync(consumerEsm, `
import assert from "node:assert/strict"
import { geocode, suggest, reverseGeocode, candidates } from "geocodelm"
import { placeToFeature, nearbyToFeature } from "geocodelm/geojson"
import { createMapLibreGeocoder } from "geocodelm/maplibre"
import { createLeafletGeocoder } from "geocodelm/leaflet"
import { createGoogleCompat, createMapboxCompat, createPhotonCompat } from "geocodelm/compat"
import manifest from "geocodelm/manifest.json" with { type: "json" }

assert.equal(manifest.version, "0.1.0")

const sf = await geocode("San Fransisco CA")
assert.equal(sf?.name, "San Francisco")
assert.equal(sf?.country, "US")

const paris = await reverseGeocode(48.8584, 2.2945, { landmarks: "load" })
assert.equal(paris?.name, "Paris")
assert.ok(paris?.landmarks?.some(l => l.name === "Eiffel Tower"))

const tower = await geocode("Eiffel Tower")
assert.equal(tower?.name, "Eiffel Tower")
assert.equal(tower?.country, "FR")

const springfield = await geocode("Springfield, Illinois")
assert.equal(springfield?.name, "Springfield")
assert.equal(springfield?.region, "Illinois")

const sfFeature = placeToFeature(sf)
assert.equal(sfFeature.geometry.type, "Point")
assert.equal(nearbyToFeature(paris).properties.name, "Paris")

const ml = createMapLibreGeocoder()
assert.equal((await ml.forwardGeocode({ query: "San Francisco" })).features[0].text, "San Francisco")
const mlSuggestions = (await ml.getSuggestions({ query: "San Fr" })).suggestions
assert.ok(mlSuggestions.length >= 1 && mlSuggestions[0].text.startsWith("San Francisco,"))
const mlPlace = (await ml.searchByPlaceId({ query: mlSuggestions[0].placeId })).place
assert.equal(mlPlace?.text, "San Francisco")

const lf = createLeafletGeocoder()
assert.equal((await lf.geocode("Springfield, Illinois"))[0].properties.region, "Illinois")

const g = createGoogleCompat()
const gSf = await g.geocode({ address: "San Francisco" })
assert.equal(gSf.status, "OK")
assert.equal(gSf.results[0].geometry.location_type, "APPROXIMATE")
const gTower = await g.geocode({ address: "Eiffel Tower" })
assert.equal(gTower.results[0].geometry.location_type, "GEOMETRIC_CENTER")
const gParis = await g.geocode({ location: { lat: 48.8584, lng: 2.2945 } })
assert.equal(gParis.results[0].formatted_address, "Paris, Île-de-France, France")

const mb = createMapboxCompat()
assert.equal((await mb.forward("Springfield, Illinois")).features[0].properties.context.region?.name, "Illinois")
assert.equal((await mb.reverse(2.2945, 48.8584)).features[0].properties.name, "Paris")

const ph = createPhotonCompat()
assert.equal((await ph.search("Eiffel Tower")).features[0].properties.countrycode, "FR")
assert.equal((await ph.reverse(48.8584, 2.2945)).features[0].properties.city, "Paris")

console.log("Consumer ESM check passed (core, geojson, maplibre, leaflet, compat, manifest)")
`)
  execFileSync(process.execPath, [consumerEsm], { cwd: consumerDir, stdio: "inherit" })

  // 5. Verify CLI execution via installed bin.
  const cliBin = join(consumerDir, "node_modules/.bin/geocodelm")
  assert.ok(existsSync(cliBin), "Missing installed bin geocodelm")
  const sfCli = JSON.parse(execFileSync(cliBin, ["San Fransisco CA", "--json"], { cwd: consumerDir, encoding: "utf8" }))
  assert.equal(sfCli.name, "San Francisco")
  const suggestCli = JSON.parse(execFileSync(cliBin, ["suggest", "San Fr", "--json"], { cwd: consumerDir, encoding: "utf8" }))
  assert.ok(Array.isArray(suggestCli) && suggestCli[0].name === "San Francisco")
  const inspectCli = JSON.parse(execFileSync(cliBin, ["inspect", "--json"], { cwd: consumerDir, encoding: "utf8" }))
  assert.equal(inspectCli.packCount, 250)
  assert.ok(inspectCli.suggestBytes > 0)
  console.log(`Consumer CLI check passed (bin geocodelm: geocode, suggest, inspect -> ${inspectCli.packCount} packs)`)

  // 6. Verify `bun build` bundles a browser consumer script importing "geocodelm".
  const browserEntry = join(consumerDir, "browser-entry.ts")
  const browserOut = join(consumerDir, "browser-out")
  writeFileSync(browserEntry, `
import { geocode, suggest, reverseGeocode } from "geocodelm"
import { placeToFeature } from "geocodelm/geojson"
import { createGoogleCompat, createMapboxCompat, createPhotonCompat } from "geocodelm/compat"
export async function lookup(q: string) {
  const hit = await geocode(q)
  return { hit, feature: hit ? placeToFeature(hit) : null, suggest, reverseGeocode, createGoogleCompat, createMapboxCompat, createPhotonCompat }
}
`)
  execFileSync("bun", ["build", browserEntry, "--target=browser", "--format=esm", "--outdir=" + browserOut], {
    cwd: consumerDir,
    stdio: ["ignore", "pipe", "inherit"],
  })
  const bundledJs = join(browserOut, "browser-entry.js")
  assert.ok(statSync(bundledJs).size > 0, "Empty Bun browser bundle")
  console.log(`Consumer Bun browser bundle passed (${(statSync(bundledJs).size / 1e3).toFixed(1)} KB)`)

  // 7. Verify consumer TypeScript declarations across all subpaths.
  const consumerTs = join(consumerDir, "check-types.ts")
  writeFileSync(consumerTs, `
import {
  geocode, candidates, suggest, geocodeBatch, reverseGeocode, reverseGeocodeBatch, preload, createGeocoder,
  type Place, type Suggestion, type Nearby, type Geocoder, type GeocoderConfig,
} from "geocodelm"
import { placeToFeature, placesToFeatureCollection, nearbyToFeature, type GeoJSONFeature } from "geocodelm/geojson"
import { createMapLibreGeocoder, type MapLibreGeocoder } from "geocodelm/maplibre"
import { createLeafletGeocoder, type LeafletGeocoder } from "geocodelm/leaflet"
import {
  createGoogleCompat, createMapboxCompat, createPhotonCompat,
  type GoogleGeocodeResponse, type MapboxV6FeatureCollection, type PhotonFeatureCollection,
} from "geocodelm/compat"

export async function typeCheck(config?: GeocoderConfig) {
  const sdk: Geocoder = createGeocoder(config)
  const p: Place | null = await geocode("San Francisco")
  const list: Place[] = await candidates("Springfield", { country: "US" })
  const sugs: Suggestion[] = await suggest("San Fr")
  const batch: (Place | null)[] = await geocodeBatch(["Paris"])
  const rev: Nearby | null = await reverseGeocode(48.8584, 2.2945)
  const revBatch: (Nearby | null)[] = await reverseGeocodeBatch([{ lat: 48.8584, lng: 2.2945 }])
  await preload({ auto: true })
  const f: GeoJSONFeature<unknown> | null = p ? placeToFeature(p) : null
  const fc = placesToFeatureCollection(sugs)
  const nf = rev ? nearbyToFeature(rev) : null
  const ml: MapLibreGeocoder = createMapLibreGeocoder(sdk)
  const lf: LeafletGeocoder = createLeafletGeocoder(undefined, sdk)
  const g: GoogleGeocodeResponse = await createGoogleCompat(sdk).geocode({ address: "Paris" })
  const mb: MapboxV6FeatureCollection = await createMapboxCompat(sdk).forward("Paris")
  const ph: PhotonFeatureCollection = await createPhotonCompat(sdk).search("Paris")
  return { list, batch, revBatch, f, fc, nf, ml, lf, g, mb, ph }
}
`)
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

  const tscBin = findTsc()
  if (tscBin) {
    execFileSync(tscBin, [
      "--noEmit", "--strict", "--target", "ES2022", "--module", "NodeNext",
      "--moduleResolution", "NodeNext", "--skipLibCheck", consumerTs,
    ], { cwd: consumerDir, stdio: "inherit" })
    console.log(`Consumer strict tsc --noEmit passed (${tscBin})`)
  } else {
    // Sanity-check all shipped .d.ts files exist and contain no unrewritten relative build paths.
    for (const dts of ["index.d.ts", "worker.d.ts", "geojson.d.ts", "maplibre.d.ts", "leaflet.d.ts", "compat.d.ts"]) {
      const content = readFileSync(join(consumerDir, "node_modules/geocodelm", dts), "utf8")
      assert.ok(content.trim().length > 0, `Empty declaration file ${dts}`)
      assert.doesNotMatch(content, /\.\.\/dist|\.ts["']/, `Broken import in ${dts}`)
    }
    console.log("Consumer TypeScript check skipped (tsc not installed locally); verified .d.ts files cleanly")
  }

  console.log("ALL PACK SMOKE CHECKS PASSED")
} finally {
  rmSync(stageDir, { recursive: true, force: true })
  rmSync(consumerDir, { recursive: true, force: true })
}
