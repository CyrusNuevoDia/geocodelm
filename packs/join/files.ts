// Workers can't create streams at startup. Probe the first time an opaque asset is requested.
import type { GeocoderConfig } from "./types.d.ts"

let format: "br" | "gz" | undefined
function packedAs() {
  if (format) return format
  try {
    new DecompressionStream("brotli" as CompressionFormat)
    return (format = "br")
  } catch {
    return (format = "gz")
  }
}

async function local(url: URL) {
  const { readFile } = await import("node:fs/promises")
  return new Response(await readFile(url))
}

async function decode(response: Response, opaque: boolean) {
  if (!opaque) return response.arrayBuffer()
  const codec = packedAs() === "br" ? "brotli" : "gzip"
  return new Response(response.body!.pipeThrough(new DecompressionStream(codec as CompressionFormat))).arrayBuffer()
}

/** The host resolves package assets (including bundler rewrites) or supplies a Worker binding. */
export function assetReader(config: GeocoderConfig, buildId: string, sizes: Record<string, number>, locate: (path: string) => URL, hostFetch?: (url: URL) => Promise<Response>) {
  const bucket = "geocodelm:" + buildId
  const persistent = config.cache === "persistent"
  const opaque = config.transport !== "http"
  const base = config.baseUrl && new URL(config.baseUrl.replace(/\/?$/, "/"), globalThis.location?.href ?? import.meta.url)
  const request = config.fetch ?? (base ? undefined : hostFetch)
  let generation = 0

  async function load(path: string, expected?: number, compressed = false) {
    const url = base ? new URL(path, base) : locate(path)
    // The build embeds the manifest's raw sizes. HTTP may already have decoded
    // Content-Encoding, so Content-Length is not a check on the bytes we use.
    async function validated(response: Response) {
      if (!response.ok) throw new Error(`${url} answered ${response.status}`)
      const bytes = await decode(response, compressed)
      if (!bytes.byteLength || (expected === undefined ? !WebAssembly.validate(bytes) : bytes.byteLength !== expected))
        throw new Error(`Invalid asset ${url} (${bytes.byteLength} bytes)`)
      return bytes
    }
    const started = generation
    let cache: Cache | undefined
    if (persistent) {
      try {
        cache = await globalThis.caches?.open(bucket)
        const cached = await cache?.match(url.href)
        if (cached) {
          try {
            return await validated(cached)
          } catch {
            await cache!.delete(url.href)
          }
        }
      } catch {
        // CacheStorage may be disabled, or the cached body damaged. Fetch a fresh copy.
      }
    }

    const response = await (request ? request(url) : url.protocol === "file:" ? local(url) : fetch(url))
    const copy = cache && response.ok && response.clone()
    const bytes = await validated(response)
    if (cache && copy && generation === started) {
      try {
        await cache.put(url.href, copy)
      } catch {
        // A quota error must not discard a successful download.
      }
    }
    return bytes
  }

  return {
    read: (name: string) => load(opaque ? `${packedAs()}/${name}.bin` : `${name}.bin`, sizes[name], opaque),
    wasm: (file: string) => load("wasm/" + file),
    async clear() {
      generation++
      if (!persistent) return
      try {
        await globalThis.caches?.delete(bucket)
      } catch {
        // Private browsing and some Workers have no writable CacheStorage.
      }
    },
  }
}
