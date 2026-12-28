// The SDK's decoders and ranking, with a same-origin, measurable asset transport.
import { connect } from "../packs/join/geocoder.ts"
import { create as createWorld } from "geocodelm-page/world"
import { create as createMap } from "geocodelm-page/reverse"

declare const ASSETS: { countries: string[]; sizes: Record<string, number>; world: string[]; map: string[] }
const { countries, sizes, world, map } = ASSETS
const loaded = new Map<string, ArrayBuffer>()
let offline = false, bytes = 0, backgroundBytes = 0, requests = 0, blocked = 0
let lastError: Error
export function setOffline(value: boolean) { offline = value }
export function getLoadedFiles() {
  return Array.from(loaded, ([name, data]) => ({ name, bytes: data.byteLength }))
}
export function getNetworkStats() { return { offline, requests, blocked, bytes, backgroundBytes } }

async function read(name: string) {
  const wasm = name.endsWith(".wasm")
  const background = name === "suggest" || name.startsWith("reverse-") || name === "map.wasm"
  let data = loaded.get(name)
  if (!data) {
    if (offline) {
      blocked++
      lastError = new Error(`Offline — ${name} isn’t loaded. Reconnect to download it.`)
      throw lastError
    }
    requests++
    const file = wasm || name.startsWith("reverse-") ? name : name + ".bin"
    const response = await fetch(new URL("files/" + file, import.meta.url), { cache: "no-store", priority: name === "suggest" ? "high" : "auto" })
    if (!response.ok) throw new Error(`${file} returned HTTP ${response.status}`)
    data = await response.arrayBuffer()
    bytes += data.byteLength
    if (background) backgroundBytes += data.byteLength
    loaded.set(name, data)
    window.dispatchEvent(new Event("packload"))
  }
  // A decoded country can be evicted by the SDK. Keep its compressed response for offline reuse.
  if (wasm) return data
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()
}

async function parts(prefix: string, files: string[]) {
  return Object.fromEntries(await Promise.all(files.map(async file =>
    [file, await read(file.endsWith(".wasm") ? file : prefix + "-" + file)])))
}

let opening: Promise<Awaited<ReturnType<typeof createMap>>> | undefined
export function reverse() {
  return opening ??= parts("reverse", map).then(createMap).catch(error => {
    opening = undefined
    throw error
  })
}

const sdk = connect({
  countries, sizes, reverse,
  suggest: () => read("suggest"),
  router: () => read("router"),
  cities: () => read("cities"),
  words: () => read("words"),
  index: () => read("index"),
  rare: () => read("rare"),
  pack: country => sizes[country] ? read(country) : undefined,
  apart: country => sizes[country + "-sights"] ? read(country + "-sights") : undefined,
  world: async () => createWorld(await parts("world", world)),
})

// The SDK can recover from a failed country request with its world model. A deliberate
// disconnection should tell the user which pack is missing instead of masking that miss.
function forward<A extends unknown[], R>(run: (...args: A) => Promise<R>) {
  return async (...args: A) => {
    const before = blocked
    try {
      const result = await run(...args)
      if (blocked !== before) throw lastError
      return result
    } catch (error) {
      if (blocked !== before) throw lastError
      throw error
    }
  }
}
export const geocode = forward(sdk.geocode)
export const candidates = forward(sdk.candidates)
export const geocodeBatch = forward(sdk.geocodeBatch)
export const { suggest, reverseGeocode, reverseGeocodeBatch, preload } = sdk
