// The SDK's decoders and ranking, with a same-origin, measurable asset transport.
import { connect } from "../packs/join/geocoder.ts"
import { create as createWorld } from "geocodelm-page/world"
import { create as createMap } from "geocodelm-page/reverse"

declare const ASSETS: { countries: string[]; sizes: Record<string, number>; world: string[]; map: string[] }
const { countries, sizes, world, map } = ASSETS
const loaded = new Map<string, ArrayBuffer>()
let offline = false, bytes = 0, backgroundBytes = 0, requests = 0, blocked = 0
const pending = new Map<string, Promise<ArrayBuffer>>()
export function setOffline(value: boolean) { offline = value }
export function getLoadedFiles() {
  return Array.from(loaded, ([name, data]) => ({ name, bytes: data.byteLength }))
}
export function getNetworkStats() { return { offline, requests, blocked, bytes, backgroundBytes } }

async function decode(name: string, data: ArrayBuffer) {
  if (name.endsWith(".wasm")) {
    if (!WebAssembly.validate(data)) throw new Error(`Invalid ${name}`)
    return data
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))
  const raw = await new Response(stream).arrayBuffer()
  if (!raw.byteLength || (sizes[name] !== undefined && raw.byteLength !== sizes[name])) {
    throw new Error(`Invalid size for ${name}`)
  }
  return raw
}

async function read(name: string) {
  const cached = loaded.get(name)
  if (cached) {
    try {
      return await decode(name, cached)
    } catch {
      if (loaded.get(name) === cached) loaded.delete(name)
    }
  }
  const current = pending.get(name)
  if (current) return current
  const work = download(name).finally(() => pending.delete(name))
  pending.set(name, work)
  return work
}

async function download(name: string) {
  const file = name.endsWith(".wasm") || name.startsWith("reverse-") ? name : name + ".bin"
  for (let attempt = 0; ; attempt++) {
    if (offline) {
      blocked++
      throw new Error(`Offline — ${name} isn’t loaded. Reconnect to download it.`)
    }
    requests++
    const response = await fetch(new URL("files/" + file, import.meta.url), { cache: "no-store", priority: name === "suggest" ? "high" : "auto" })
    if (!response.ok) throw new Error(`${file} returned HTTP ${response.status}`)
    let data, raw
    try {
      data = await response.arrayBuffer()
      bytes += data.byteLength
      if (name === "suggest" || name.startsWith("reverse-") || name === "map.wasm") backgroundBytes += data.byteLength
      raw = await decode(name, data)
    } catch (error) {
      if (attempt) throw error
      continue
    }
    // Retain only validated compressed bytes for offline reuse after SDK eviction.
    loaded.set(name, data)
    window.dispatchEvent(new Event("packload"))
    return raw
  }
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

function createSDK(countryFile = read) {
  return connect({
    countries, sizes, reverse,
    suggest: () => read("suggest"),
    router: () => read("router"),
    cities: () => read("cities"),
    words: () => read("words"),
    index: () => read("index"),
    rare: () => read("rare"),
    pack: country => sizes[country] ? countryFile(country) : undefined,
    apart: country => sizes[country + "-sights"] ? countryFile(country + "-sights") : undefined,
    world: async () => createWorld(await parts("world", world)),
  })
}

const sdk = createSDK()
// Offline country misses can be swallowed by the SDK's world fallback. Give each
// offline operation its own readers so another lookup cannot supply its error.
function forward<A extends unknown[], R>(method: (client: typeof sdk) => (...args: A) => Promise<R>) {
  return async (...args: A) => {
    if (!offline) return method(sdk)(...args)
    let missing: unknown
    const client = createSDK(async name => {
      try {
        return await read(name)
      } catch (error) {
        missing ??= error
        throw error
      }
    })
    const result = await method(client)(...args)
    if (missing) throw missing
    return result
  }
}
export const geocode = forward(client => client.geocode)
export const candidates = forward(client => client.candidates)
export const geocodeBatch = forward(client => client.geocodeBatch)
export const { suggest, reverseGeocode, reverseGeocodeBatch, preload } = sdk
