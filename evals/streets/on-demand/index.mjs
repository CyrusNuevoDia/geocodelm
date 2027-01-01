import { AsyncLocalStorage } from "node:async_hooks"
import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { openHouses, openRemote, openTownSearch, plain } from "../../../datasets/v6/reader/street.mjs"
import { PageMiss, addressDirectory, cities, tiles } from "./tiles.mjs"
import { gps } from "./gps.mjs"
import { spatial } from "./spatial.mjs"
import { columns, directory } from "./directory.mjs"
import { primaryNames, townPages, TownMiss } from "./towns.mjs"
import { httpBucket } from "./http.mjs"

const cacheDir = new URL("../../../datasets/v2/cache/", import.meta.url)
const startup = {
  address: "29a2895537d43a653b2d2b03b4afd5b48ad5ef78f6d65c78bf53eb58151e4b83",
  town: "938eeb293e402a72f5a8347405c3d97eec787430c1c88e9bd48091c15d61458f",
  wide: "f825340c5fce5e74c56bfc8b6ea9c06d24ee3b5619ccfd9611f7d572ff45b451",
}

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
  bucket = httpBucket(), offline = false, reverseOnly = false, cache = true, maxRequests, maxBytes,
} = {}) {
  if (maxRequests !== undefined && (!Number.isSafeInteger(maxRequests) || maxRequests < 0)) {
    throw RangeError("maxRequests must be a nonnegative integer")
  }
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 0)) {
    throw RangeError("maxBytes must be a nonnegative integer")
  }
  if (offline) return openHouses(fileURLToPath(new URL("../../../datasets/v1/houses/", import.meta.url)))

  // Count actual GETs per lookup, even when lookups and page reads overlap.
  // A cold lookup also pays for its routing directory.
  const context = new AsyncLocalStorage()
  function limited(lookup) {
    return (...args) => context.run({
      remaining: maxRequests ?? Infinity,
      bytes: maxBytes ?? Infinity,
      pinned: new Map(),
    }, lookup, ...args)
  }

  const stats = { gets: 0, bytes: 0 }
  async function download(key, range, length = range?.length) {
    const current = context.getStore()
    if (current) {
      if (current.remaining === 0) {
        throw Object.assign(Error("Lookup needs more than " + maxRequests + " GETs"), { code: "REQUEST_LIMIT" })
      }
      if (length > current.bytes) {
        throw Object.assign(Error("Lookup needs more than " + maxBytes + " bytes"), { code: "BYTE_LIMIT" })
      }
      current.bytes -= length
      current.remaining--
    }
    stats.gets++
    const object = await bucket.get(key, range && { range })
    const bytes = await object.arrayBuffer()
    stats.bytes += bytes.byteLength
    return bytes
  }

  async function load(mode, input) {
    const digest = startup[mode]
    if (mode === "address") {
      let initial
      const bytes = await verified(digest, cache, async () => {
        const city = plain(input.split(/[,，]/).slice(1).join(","))
        initial = await addressDirectory(city, download)
        return initial.directory
      })
      return { ...directory(bytes), initial }
    }
    const prefix = mode === "wide" ? "v2/houses/start" : "v5/houses/" + mode
    const key = prefix + "-" + digest.slice(0, 16) + ".br"
    return directory(await verified(digest, cache, () => download(key, undefined, mode === "wide" ? 2931436 : 66621)))
  }

  let exact, reverse, names, towns, townReader, townLoad, address
  function loadTowns() {
    townLoad ??= load("town").then(({ labels }) => {
      towns = townPages(JSON.parse(labels.towns), download, context)
      townReader = openTownSearch(towns)
    }).finally(() => { townLoad = undefined })
    return townLoad
  }

  const readers = new Map()
  async function create(mode, input) {
    // A broad prefix reuses the address directory and adds number-first postings.
    if (mode === "address") address = await load(mode, input)
    const { labels, spans, initial } = address
    if (mode === "wide") spans.push(...(await load("wide")).spans)
    const { counts } = JSON.parse(spans[0].data)
    const spatial = tiles(columns(labels.tiles, [4, 3]), counts.points, download, context)
    const map = { tiles: spatial, isPageMiss: error => error instanceof PageMiss }
    const [ids, offsets] = columns(labels.streets, [2, 4])
    map.blocks = JSON.stringify(JSON.parse(labels.names).map((key, i) => [key, ids[i], offsets[i]]))
    map.patterns = labels.patterns
    map.ranges = columns(labels.ranges, [4, 4])
    map.cities = cities(JSON.parse(labels.cityOffsets), counts.city, download, context, initial)
    map.extents = map.cities.extents
    Object.defineProperty(map, "towns", {
      get() {
        if (!towns) throw new PageMiss(loadTowns)
        return towns
      },
    })
    async function get(key, { range }) {
      if (key.startsWith("v1/houses/")) {
        const start = Number(key.slice(-2)) * 128 * 1024 * 1024 + range.offset
        const span = spans.find(s => start >= s.start && start + range.length <= s.start + s.data.length)
        if (span) {
          const offset = start - span.start
          return { range, arrayBuffer: () => span.data.subarray(offset, offset + range.length) }
        }
      }
      return { range, arrayBuffer: () => download(key, range) }
    }
    return openRemote({ get }, { labels: map, wide: mode === "wide" })
  }

  function reader(mode, input) {
    if (!readers.has(mode)) {
      readers.set(mode, create(mode, input).catch(error => {
        readers.delete(mode)
        throw error
      }))
    }
    return readers.get(mode)
  }

  async function lookup(mode, args) {
    if (mode === "gps") reverse ??= gps(download, context)
    if (mode === "exact") exact ??= spatial(download, context)
    while (true) {
      try {
        if (mode === "gps") return reverse(...args)
        if (mode === "exact") {
          const hit = exact(args[0])
          if (hit) return hit
          mode = "address"
        }
        if (mode === "town") {
          const [input, limit = 1] = args
          if (limit === 1) {
            names ??= primaryNames(download, context)
            const hit = names(input)
            if (hit) return [{ ...hit }]
          }
          if (!towns) await loadTowns()
          if (!input.includes(",") || townReader.country(input.split(",").at(-1).trim())) {
            return townReader.search(input, limit)
          }
          mode = "address"
        }
        const db = await reader(mode, args[0])
        return await db.geocode(...args)
      } catch (error) {
        if (error instanceof PageMiss) await error.load()
        else if (error instanceof TownMiss) await Promise.all(error.ranges.map(towns.fill))
        else if (mode === "address" && (error.code === "WIDE_PREFIX" || error.code === "PAGE_LIMIT")) mode = "wide"
        else throw error
      }
    }
  }
  function geocode(input, limit = 1) {
    if (!input.trim() || limit <= 0) return Promise.resolve([])
    if (!/\p{N}/u.test(input)) return lookup("town", [input, limit])
    const exact = limit === 1 && /[,，]/.test(input)
    return lookup(exact ? "exact" : "address", [input, limit])
  }
  return {
    ...!reverseOnly && { geocode: limited(geocode) },
    reverseGeocode: limited((...args) => lookup("gps", args)),
    stats: () => ({ ...stats }),
    close() {
      for (const db of readers.values()) db.then(value => value.close(), () => {})
      readers.clear()
      exact = reverse = names = address = towns = townReader = undefined
    },
  }
}
