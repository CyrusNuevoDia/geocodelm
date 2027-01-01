import { AsyncLocalStorage } from "node:async_hooks"
import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { openHouses, openRemote } from "../../../datasets/v2/reader/street.mjs"
import { directory } from "./directory.mjs"
import { httpBucket } from "./http.mjs"

const cacheDir = new URL("../../../datasets/v2/cache/", import.meta.url)
const startup = {
  gps: "264b0026640d8ea3784461fe33195b79a328777bf5ec44cb70f9bd59b5ae82aa",
  both: "c5b80746ca400a4f846d934f6ad06d1ed22563254b2cb424d3b38a1a69111ec7",
  wide: "f825340c5fce5e74c56bfc8b6ea9c06d24ee3b5619ccfd9611f7d572ff45b451",
}
const towns = "c2cb881e7c673949d8b3c258690a17dd397ce0ddf85509b47f3f781ac10be72f"

async function verified(digest, cache, download) {
  const path = new URL(digest, cacheDir)
  const matches = bytes => createHash("sha256").update(bytes).digest("hex") === digest
  if (cache) {
    try {
      const saved = await readFile(path)
      if (matches(saved)) return saved
    } catch (error) {
      if (error.code !== "ENOENT") throw error
    }
  }
  const bytes = Buffer.from(await download())
  if (!matches(bytes)) throw Error("Incorrect map data for " + digest)
  if (cache) {
    await mkdir(cacheDir, { recursive: true })
    const temp = new URL(randomUUID(), cacheDir)
    await writeFile(temp, bytes)
    await rename(temp, path)
  }
  return bytes
}

export async function open({
  bucket = httpBucket(), offline = false, reverseOnly = false, cache = true, maxRequests,
} = {}) {
  if (maxRequests !== undefined && (!Number.isSafeInteger(maxRequests) || maxRequests < 0)) {
    throw RangeError("maxRequests must be a nonnegative integer")
  }
  if (offline) return openHouses(fileURLToPath(new URL("../../../datasets/v1/houses/", import.meta.url)))

  // Count actual GETs per lookup, even when lookups and page reads overlap.
  // Opening the directory runs outside this context.
  const budget = maxRequests === undefined ? null : new AsyncLocalStorage()
  function limited(lookup) {
    if (!budget) return lookup
    return (...args) => budget.run({ remaining: maxRequests }, lookup, ...args)
  }

  const stats = { gets: 0, bytes: 0 }
  async function download(key, range) {
    const current = budget?.getStore()
    if (current) {
      if (current.remaining === 0) {
        throw Object.assign(Error("Lookup needs more than " + maxRequests + " GETs"), { code: "REQUEST_LIMIT" })
      }
      current.remaining--
    }
    stats.gets++
    const object = await bucket.get(key, range && { range })
    const bytes = await object.arrayBuffer()
    stats.bytes += bytes.byteLength
    return bytes
  }
  async function load(digest) {
    const key = "v2/houses/start-" + digest.slice(0, 16) + ".br"
    return directory(await verified(digest, cache, () => download(key)))
  }

  const { labels, spans } = await load(reverseOnly ? startup.gps : startup.both)
  async function get(key, { range }) {
    if (key.startsWith("v1/houses/")) {
      const start = Number(key.slice(-2)) * 128 * 1024 * 1024 + range.offset
      const span = spans.find(s => start >= s.start && start + range.length <= s.start + s.data.length)
      if (span) {
        const offset = start - span.start
        return { range, arrayBuffer: () => span.data.subarray(offset, offset + range.length) }
      }
      // The town dictionary is a single compressed file inside the v1 archive.
      if (start === 1160475136 && range.length === 9977559) {
        return { range, arrayBuffer: () => verified(towns, cache, () => download(key, range)) }
      }
    }
    return { range, arrayBuffer: () => download(key, range) }
  }

  const db = await openRemote({ get }, { reverseOnly, labels })
  // A short prefix can span thousands of street pages. The older number-first
  // index can narrow that search without walking the full street dictionary.
  let fallback
  async function byNumber() {
    const extra = await load(startup.wide)
    spans.push(...extra.spans)
    return openRemote({ get }, { wide: true, labels })
  }
  async function geocode(...args) {
    try {
      return await db.geocode(...args)
    } catch (error) {
      if (error.code !== "WIDE_PREFIX" && error.code !== "PAGE_LIMIT") throw error
      fallback ??= byNumber().catch(error => {
        fallback = undefined
        throw error
      })
      return (await fallback).geocode(...args)
    }
  }

  return {
    ...!reverseOnly && { geocode: limited(geocode) },
    reverseGeocode: limited(db.reverseGeocode),
    stats: () => ({ ...stats }),
    close() {
      db.close()
      fallback?.then(reader => reader.close())
    },
  }
}
