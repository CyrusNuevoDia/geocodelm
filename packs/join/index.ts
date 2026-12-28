// geocode() from a router and one pack a country, straight from this repo's dist folders. build/build.ts makes the package that ships.
// WORLD=<folder> takes another package for the whole world: the benchmark may only score one of forward/final/bench-*.
import { readdirSync } from "node:fs"
import { createRequire } from "node:module"
import type { Geocoder, GeocoderConfig } from "./types.d.ts"
import { joined } from "../sights/format.ts"
import { connect, type Files } from "./geocoder.ts"

export type * from "./types.d.ts"

async function file(path: string) {
  const { readFile } = await import("node:fs/promises")
  const bytes = await readFile(new URL(`../../${path}`, import.meta.url))
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
}
const world = globalThis.process?.env.WORLD ?? "forward/final/2mb"

// Packs that make room for their sights are in packs/sights/dist/packs. SIGHTS=none does without sights.
const sights = globalThis.process?.env.SIGHTS ?? "packs/sights/dist"
const packAndSights = async (country: string) => {
  if (sights === "none") return file(`packs/dist/${country}.bin`)
  const pack = await file(`${sights}/packs/${country}.bin`).catch(() => file(`packs/dist/${country}.bin`))
  return file(`${sights}/${country}.bin`).then((s) => joined(new Uint8Array(pack), new Uint8Array(s)), () => pack)
}

/** The countries whose sights have a file of their own, see packs/sights/build/build.ts. */
const APART = ["US", "IN", "RU"]

const countries = readdirSync(new URL("../dist/", import.meta.url)).filter((file) => /^[A-Z]{2}\.bin$/.test(file)).map((file) => file.slice(0, 2))
const files = {
  countries,
  suggest: () => file("packs/join/dist/suggest.bin"),
  reverse: async () => (await import(new URL("../../reverse/final2/5mb/dist/index.js", import.meta.url).href)).open(),
  router: () => file("packs/router/dist/router.bin"),
  cities: () => file("packs/join/dist/cities.bin"),
  // The only two codes that the router knows and no pack has are of countries that no longer exist.
  pack: (country) => countries.includes(country) ? packAndSights(country) : undefined,
  words: async () => sights === "none" ? new TextEncoder().encode('{"words":{},"endings":{}}').buffer : file(`${sights}/words.bin`),
  index: () => (sights === "none" ? Promise.resolve(new ArrayBuffer(20)) : file(`${sights}/index.bin`)),
  rare: async () => sights === "none" ? new ArrayBuffer(20) : file(`${sights}/rare.bin`),
  apart: (country) => (sights !== "none" && APART.includes(country) ? file(`${sights}/apart/${country}.bin`) : undefined),
  // For build/fit-sights.ts.
  watch: (...seen) => (globalThis as any).watchSights?.(...seen),
  world: async () => (await import(new URL(`../../${world}/dist/index.js`, import.meta.url).href)).open(),
} satisfies Files
const sdk = connect(files)
export const open = () => sdk.open(countries)
export const { geocode, candidates, suggest, geocodeBatch, reverseGeocode, reverseGeocodeBatch, preload } = sdk

/** Scorers use the source engines above. Custom transports target the versioned built assets. */
export function createGeocoder(config: GeocoderConfig = {}): Geocoder {
  if (config.fetch || config.baseUrl || config.cache || config.transport) {
    const built: typeof import("./types.d.ts") = createRequire(import.meta.url)("./dist/index.js")
    return built.createGeocoder(config)
  }
  const { open, ...instance } = connect(files, config.cacheBytes, config)
  return instance
}
