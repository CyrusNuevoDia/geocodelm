// The package as the page runs it. Only the files differ: they are base64 text, because a shared page can't serve .bin files as they are.
import { create as createWorld } from "../forward/final/2mb/dist/index.js"
import { connect } from "../packs/join/geocoder.ts"
import { connectReverse } from "../packs/join/reverse.ts"
import { create as createMap } from "geocodelm-page/reverse"

declare const PACKS: string, APART: string, WORLD: string[], WORLD_WASM: string[], MAP: string[], MAP_WASM: string[] // set by build.ts

/** What has been downloaded so far, by name and in bytes. */
export const loaded: { name: string; bytes: number }[] = []

async function fetched(path: string) {
  const answer = await fetch(new URL(`files/${path}`, import.meta.url))
  if (!answer.ok) throw new Error(`${path} answered ${answer.status}`)
  return answer
}
async function read(name: string) {
  const packed = Uint8Array.from(atob(await (await fetched(`${name}.txt`)).text()), (c) => c.charCodeAt(0))
  loaded.push({ name, bytes: packed.length })
  return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
}
const parts = async (of: string, data: string[], wasm: string[]) =>
  Object.fromEntries(await Promise.all([...data.map(async (f) => [f, await read(`${of}-${f}`)]), ...wasm.map(async (f) => [f, await (await fetched(f)).arrayBuffer()])]))

const packs = PACKS.split(" ")
export const { geocode } = connect({
  router: () => read("router"),
  cities: () => read("cities"),
  words: () => read("words"),
  index: () => read("index"),
  rare: () => read("rare"),
  apart: (country) => (APART.split(" ").includes(country) ? read(`${country}-sights`) : undefined),
  pack: (country) => (packs.includes(country) ? read(country) : undefined),
  world: async () => createWorld(await parts("world", WORLD, WORLD_WASM)),
})

const opened = parts("reverse", MAP, MAP_WASM).then(createMap)
/** The map is drawn by asking the reverse package about every pixel. */
export const map = () => opened
export const reverseGeocode = connectReverse(map)
