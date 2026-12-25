// geocode() from a router and one pack a country, straight from this repo's dist folders. build/build.ts makes the package that ships.
// WORLD=<folder> takes another package for the whole world: the benchmark may only score one of forward/final/bench-*.
import { connect } from "./geocoder.ts"

export type { Options, Place } from "./geocoder.ts"

async function file(path: string) {
  const { readFile } = await import("node:fs/promises")
  const bytes = await readFile(new URL(`../../${path}`, import.meta.url))
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
}
const world = globalThis.process?.env.WORLD ?? "forward/final/2mb"

export const { geocode, candidates } = connect({
  router: () => file("packs/router/dist/router.bin"),
  cities: () => file("packs/join/dist/cities.bin"),
  // The only two codes that the router knows and no pack has are of countries that no longer exist.
  pack: (country) => (country === "CS" || country === "AN" ? undefined : file(`packs/dist/${country}.bin`)),
  world: async () => (await import(new URL(`../../${world}/dist/index.js`, import.meta.url).href)).open(),
})
