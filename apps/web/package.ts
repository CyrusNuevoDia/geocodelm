// The SDK's decoders and ranking, with a same-origin, measurable, Cache-API-backed transport.
import { connect } from "../../packages/forward/src/geocoder.ts"
import { guessCountryFromEnvironment } from "../../models/autocomplete/index.ts"
import { create as createWorld } from "geocodelm-page/world"
import { create as createMap } from "geocodelm-page/reverse"

declare const ASSETS: { buildId: string; countries: string[]; sizes: Record<string, number>; world: string[]; map: string[] }
const { buildId, countries, sizes, world, map } = ASSETS
const CACHE_PREFIX = "geocodelm-page:"
const CACHE_NAME = CACHE_PREFIX + buildId

const loaded = new Map<string, ArrayBuffer>()
const origins = new Map<string, "network" | "cache">()
let offline = false, bytes = 0, backgroundBytes = 0, requests = 0, blocked = 0, cacheHits = 0, cachedBytes = 0
let cacheGeneration = 0
const pending = new Map<string, Promise<ArrayBuffer>>()

function getCacheStorage(): CacheStorage | null {
  try {
    return typeof globalThis.caches !== "undefined" ? globalThis.caches : null
  } catch {
    return null
  }
}

const detected = guessCountryFromEnvironment()
export const localCountry = detected && countries.includes(detected) ? detected : null
export const cacheName = CACHE_NAME
export const hasPersistentCache = getCacheStorage() !== null

// Prune caches from older builds after startup so it never contends with initial fetches.
if (hasPersistentCache) {
  setTimeout(() => {
    const storage = getCacheStorage()
    if (!storage) return
    try {
      storage.keys().then(keys => Promise.all(
        keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => storage.delete(key))
      )).catch(() => {})
    } catch {
      // Ignore restricted CacheStorage environments.
    }
  }, 2000)
}

export function setOffline(value: boolean) { offline = value }
export function getLoadedFiles() {
  return Array.from(loaded, ([name, data]) => ({ name, bytes: data.byteLength, source: origins.get(name) ?? "network" }))
}
export function getNetworkStats() {
  return { offline, requests, blocked, bytes, backgroundBytes, cacheHits, cachedBytes, cacheName }
}

function assetUrl(name: string) {
  const file = name.endsWith(".wasm") || name.startsWith("reverse-") ? name : name + ".bin"
  return { file, url: new URL("files/" + file, import.meta.url) }
}

let bucketPromise: Promise<Cache | null> | undefined
function openBucket(): Promise<Cache | null> {
  const storage = getCacheStorage()
  if (!storage) return Promise.resolve(null)
  try {
    return bucketPromise ??= storage.open(CACHE_NAME).catch(() => {
      bucketPromise = undefined
      return null
    })
  } catch {
    bucketPromise = undefined
    return Promise.resolve(null)
  }
}

function validateHeader(name: string, raw: ArrayBuffer) {
  if (raw.byteLength < 4) throw new Error(`Invalid header for ${name}`)
  const view = new DataView(raw)
  if (name.endsWith(".wasm")) {
    if (view.getUint32(0) !== 0x0061736d || !WebAssembly.validate(raw)) throw new Error(`Invalid ${name}`)
    return
  }
  if (name === "suggest") {
    if (raw.byteLength < 12 || view.getUint32(0) !== 0x53554732) throw new Error("Invalid SUG2 header for suggest")
    // Check both tables fit before caching, without constructing the search index twice.
    const count = view.getUint32(4, true), aliases = view.getUint32(8, true)
    if (!count || count > 65536 || 12 + count * 8 + aliases * 2 >= raw.byteLength) {
      throw new Error("Invalid SUG2 table sizes for suggest")
    }
    return
  }
  if (name === "router") {
    if (raw.byteLength < 32 || view.getUint32(0, true) !== 3) throw new Error("Invalid header for router")
    return
  }
  if (/^[A-Z]{2}$/.test(name)) {
    const magic = view.getUint32(0)
    if (magic === 0x53494748) {
      if (raw.byteLength < 8 || 8 + view.getUint32(4) > raw.byteLength) throw new Error(`Invalid SIGH header for ${name}`)
      return
    }
    if (magic === 0x41534941) return
    const headLength = view.getUint32(0, true)
    if (headLength > 0 && 4 + headLength <= raw.byteLength && view.getUint8(4) === 0x7b) return
    throw new Error(`Invalid header for ${name}`)
  }
}

async function decode(name: string, data: ArrayBuffer) {
  if (name.endsWith(".wasm")) {
    validateHeader(name, data)
    return data.slice(0)
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))
  const raw = await new Response(stream).arrayBuffer()
  if (!raw.byteLength || (sizes[name] !== undefined && raw.byteLength !== sizes[name])) {
    throw new Error(`Invalid size for ${name}`)
  }
  validateHeader(name, raw)
  return raw
}

async function read(name: string) {
  const cached = loaded.get(name)
  if (cached) {
    try {
      return await decode(name, cached)
    } catch {
      if (loaded.get(name) === cached) {
        loaded.delete(name)
        origins.delete(name)
      }
    }
  }
  let work = pending.get(name)
  if (!work) {
    work = loadAsset(name).finally(() => {
      if (pending.get(name) === work) pending.delete(name)
    })
    pending.set(name, work)
  }
  // Always hand each consumer its own ArrayBuffer so concurrent decoders calling
  // ArrayBuffer.prototype.transfer(0) never detach a shared buffer.
  return (await work).slice(0)
}

async function loadAsset(name: string) {
  const { file, url } = assetUrl(name)
  const started = cacheGeneration
  const bucket = await openBucket()
  if (bucket) {
    try {
      const hit = await bucket.match(url.href)
      if (hit) {
        const data = await hit.arrayBuffer()
        try {
          const raw = await decode(name, data)
          if (cacheGeneration === started) {
            loaded.set(name, data)
            origins.set(name, "cache")
            cacheHits++
            cachedBytes += data.byteLength
            window.dispatchEvent(new Event("packload"))
          }
          return raw
        } catch {
          // Evict corrupt cached bytes before falling through to network.
          await bucket.delete(url.href).catch(() => {})
        }
      }
    } catch {
      // CacheStorage read error: fall through to network.
    }
  }
  return download(name, file, url, bucket, started)
}

async function download(name: string, file: string, url: URL, bucket: Cache | null, started: number) {
  for (let attempt = 0; ; attempt++) {
    if (offline) {
      blocked++
      throw new Error(`Offline — ${name} isn’t loaded. Reconnect to download it.`)
    }
    requests++
    const response = await fetch(url, { cache: "no-store", priority: name === "suggest" ? "high" : "auto" })
    if (!response.ok) throw new Error(`${file} returned HTTP ${response.status}`)
    let data: ArrayBuffer, raw: ArrayBuffer
    try {
      data = await response.arrayBuffer()
      bytes += data.byteLength
      if (name === "suggest" || name.startsWith("reverse-") || name === "map.wasm") backgroundBytes += data.byteLength
      raw = await decode(name, data)
    } catch (error) {
      if (attempt) throw error
      continue
    }
    // Persist only validated compressed bytes for 0-byte offline reuse across reloads.
    if (bucket && cacheGeneration === started) {
      try {
        await bucket.put(url.href, new Response(data.slice(0), {
          headers: { "Content-Type": name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream" },
        }))
      } catch {
        // Quota or storage errors must never break a validated download.
      }
    }
    if (cacheGeneration === started) {
      loaded.set(name, data)
      origins.set(name, "network")
      window.dispatchEvent(new Event("packload"))
    }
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

function createSDK(countryFile: typeof read | null = read) {
  return connect({
    countries: countryFile ? countries : [], sizes, reverse,
    suggest: () => read("suggest"),
    router: () => read("router"),
    cities: () => read("cities"),
    words: () => read("words"),
    index: () => read("index"),
    rare: () => read("rare"),
    pack: country => sizes[country] ? countryFile?.(country) : undefined,
    apart: country => sizes[country + "-sights"] ? countryFile?.(country + "-sights") : undefined,
    world: async () => createWorld(await parts("world", world)),
  })
}

// The homepage uses only the global models so changing cities never needs another download.
export async function loadDemo() {
  const demo = createSDK(null)
  await Promise.all([
    demo.preload({ reverse: true, router: true, suggest: true }),
    parts("world", world),
    read("rare"),
  ])
  return demo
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

export async function preloadAuto(signal?: AbortSignal) {
  await sdk.preload({ auto: true, signal })
  return localCountry
}

export async function clearCache() {
  cacheGeneration++
  loaded.clear()
  origins.clear()
  pending.clear()
  opening = undefined
  bucketPromise = undefined
  await sdk.clearCache()
  const storage = getCacheStorage()
  if (storage) {
    try {
      await storage.delete(CACHE_NAME)
    } catch {
      // Ignore restricted CacheStorage environments.
    }
  }
  window.dispatchEvent(new Event("packload"))
}

export const geocode = forward(client => client.geocode)
export const candidates = forward(client => client.candidates)
export const geocodeBatch = forward(client => client.geocodeBatch)
export const { suggest, reverseGeocode, reverseGeocodeBatch, preload } = sdk
