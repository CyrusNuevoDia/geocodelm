import type { GeocoderConfig } from "./types.d.ts"

// Workers can't create streams at startup. CDN exports include gzip for runtimes without Brotli.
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

async function local(url: URL, compressed: boolean) {
  const { readFile } = await import("node:fs/promises")
  const file = await readFile(url)
  const bytes = compressed ? (await import("node:zlib")).brotliDecompressSync(file) : file
  if (bytes.byteOffset === 0 && bytes.length === bytes.buffer.byteLength) return bytes.buffer as ArrayBuffer
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) as ArrayBuffer
}

async function decode(response: Response, codec?: string) {
  if (!codec) return response.arrayBuffer()
  return new Response(response.body!.pipeThrough(new DecompressionStream(codec as CompressionFormat))).arrayBuffer()
}

type Host = {
  locate(path: string): URL | undefined
  fallbackLocate?: (path: string) => Promise<URL | null> | URL | null
  hostFetch?: (url: URL) => Promise<Response>
  brotliOnly?: boolean
  unpack?: (bytes: Uint8Array) => Promise<Uint8Array>
}

/** The host resolves package assets (including bundler rewrites) or supplies a Worker binding. */
export function assetReader(config: GeocoderConfig, buildId: string, sizes: Record<string, number>, host: Host) {
  const bucket = "geocodelm:" + buildId
  const persistent = config.cache === "persistent"
  const prefix = config.r2Prefix?.replace(/^\/+|\/+$/g, "")
  const base = !config.r2 && config.baseUrl && new URL(config.baseUrl.replace(/\/?$/, "/"), globalThis.location?.href ?? import.meta.url)
  const request = config.fetch ?? (base ? undefined : host.hostFetch)
  let generation = 0

  async function unpack(response: Response, codec?: string) {
    if (codec === "brotli" && host.unpack && packedAs() !== "br") {
      const bytes = await host.unpack(new Uint8Array(await response.arrayBuffer()))
      return Uint8Array.from(bytes).buffer
    }
    return decode(response, codec)
  }

  async function load(path: string, expected?: number, codec?: string) {
    function validate(bytes: ArrayBuffer) {
      if (!bytes.byteLength || (expected === undefined ? !WebAssembly.validate(bytes) : bytes.byteLength !== expected))
        throw new Error(`Invalid asset ${path} (${bytes.byteLength} bytes)`)
      return bytes
    }
    if (config.r2) {
      const key = prefix ? prefix + "/" + path : path
      const object = await config.r2.get(key)
      if (!object) throw new Error("Missing R2 object " + key)
      const bytes = await object.arrayBuffer()
      return validate(codec ? await decode(new Response(bytes), codec) : bytes)
    }
    const url = base ? new URL(path, base) : host.locate(path) ?? await host.fallbackLocate?.(path)
    if (!url) throw new Error("Missing asset " + path)
    if (!request && url.protocol === "file:") return validate(await local(url, !!codec))

    // HTTP may have already decoded Content-Encoding. Validate the bytes we use.
    const started = generation
    let cache: Cache | undefined
    if (persistent) {
      try {
        cache = await globalThis.caches?.open(bucket)
        const cached = await cache?.match(url.href)
        if (cached?.ok) {
          try {
            return validate(await unpack(cached, codec))
          } catch {
            await cache!.delete(url.href)
          }
        }
      } catch {
        // CacheStorage may be disabled, or the cached body damaged.
      }
    }
    const response = await (request ? request(url) : fetch(url))
    if (!response.ok) throw new Error(`${url} answered ${response.status}`)
    let copy: Response | undefined
    try {
      if (cache) copy = response.clone()
    } catch {
      // Some host responses cannot be cloned.
    }
    const bytes = validate(await unpack(response, codec))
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
    read(name: string) {
      if (config.transport === "http") return load(name + ".bin", sizes[name])
      const native = !config.r2 && !request && (base ? base.protocol === "file:" : import.meta.url.startsWith("file:"))
      const br = native || (host.brotliOnly && !base && !config.r2) || packedAs() === "br"
      return load((br ? "br/" : "gz/") + name + ".bin", sizes[name], br ? "brotli" : "gzip")
    },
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
