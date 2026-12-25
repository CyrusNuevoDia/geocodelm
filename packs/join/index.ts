// geocode() from a router and one pack a country, straight from this repo's dist folders. build/build.ts makes the package that ships.
// WORLD=<folder> takes another package for the whole world: the benchmark may only score one of forward/final/bench-*.
import { joined } from "../sights/format.ts"
import { connect } from "./geocoder.ts"

export type { Options, Place } from "./geocoder.ts"

async function file(path: string) {
  const { readFile } = await import("node:fs/promises")
  const bytes = await readFile(new URL(`../../${path}`, import.meta.url))
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
}
const world = globalThis.process?.env.WORLD ?? "forward/final/2mb"

// Packs that make room for their sights are in packs/sights/dist/packs. SIGHTS=none does without sights.
const sights = globalThis.process?.env.SIGHTS ?? "packs/sights/dist"
const packAndSights = async (country: string) => {
  const pack = await file(`${sights}/packs/${country}.bin`).catch(() => file(`packs/dist/${country}.bin`))
  return file(`${sights}/${country}.bin`).then((s) => joined(new Uint8Array(pack), new Uint8Array(s)), () => pack)
}

/** The countries whose sights have a file of their own, see packs/sights/build/build.ts. */
const APART = ["US", "IN", "RU"]

export const { geocode, candidates } = connect({
  router: () => file("packs/router/dist/router.bin"),
  cities: () => file("packs/join/dist/cities.bin"),
  // The only two codes that the router knows and no pack has are of countries that no longer exist.
  pack: (country) => (country === "CS" || country === "AN" ? undefined : packAndSights(country)),
  words: () => file(`${sights}/words.bin`),
  index: () => (sights === "none" ? Promise.resolve(new ArrayBuffer(20)) : file(`${sights}/index.bin`)),
  rare: () => file(`${sights}/rare.bin`),
  apart: (country) => (APART.includes(country) ? file(`${sights}/apart/${country}.bin`) : undefined),
  // For build/fit-sights.ts.
  watch: (...seen) => (globalThis as any).watchSights?.(...seen),
  world: async () => (await import(new URL(`../../${world}/dist/index.js`, import.meta.url).href)).open(),
})
