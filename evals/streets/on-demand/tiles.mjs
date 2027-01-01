import { zstdDecompressSync } from "node:zlib"

export class PageMiss extends Error {
  constructor(load) {
    super("Map page required")
    this.load = load
  }
}

// The scorer is synchronous. Pin its pages across retries even when another
// lookup evicts them from the shared reader cache.
export function pages(capacity, context, load) {
  const cache = new Map()
  const pending = new Map()
  return id => {
    const { pinned } = context.getStore()
    if (!pinned.has(cache)) pinned.set(cache, new Map())
    const local = pinned.get(cache)
    if (local.has(id)) return local.get(id)
    if (cache.has(id)) {
      const page = cache.get(id)
      cache.delete(id)
      cache.set(id, page)
      local.set(id, page)
      return page
    }
    throw new PageMiss(async () => {
      if (!pending.has(id)) pending.set(id, load(id).finally(() => pending.delete(id)))
      const page = await pending.get(id)
      local.set(id, page)
      cache.set(id, page)
      if (cache.size > capacity) cache.delete(cache.keys().next().value)
    })
  }
}

export function decode(bytes) {
  const count = bytes.readUInt32LE(0)
  const size = bytes.readUInt32LE(4)
  const start = 8 + count * 8
  const compressed = bytes.subarray(start + size)
  const labels = JSON.parse(zstdDecompressSync(compressed, { maxOutputLength: 8 << 20 }))
  const names = labels.map(([deltas, values]) => {
    let id = 0
    return new Map(deltas.map((delta, i) => [id += delta, values[i]]))
  })
  const key = i => bytes.readUInt32LE(8 + i * 8)
  const offset = i => start + (i === count ? size : bytes.readUInt32LE(12 + i * 8))
  return { count, names, key, read: i => bytes.subarray(offset(i), offset(i + 1)) }
}

// Split on tile boundaries so each file fits in the edge cache and a tile
// never needs a second range request.
const parts = [[22528, "f0f61699d0423833"], [12288, "be82df00b95c5354"], [0, "e71511c83981a829"]]

export function tiles([keys, offsets], count, download, context) {
  const get = pages(32, context, async id => {
    const [first, file] = parts.find(([start]) => id >= start)
    const offset = offsets[id] - offsets[first]
    const length = offsets[id + 1] - offsets[id]
    const data = await download("v4/houses/tiles-" + file + ".bin", { offset, length })
    return decode(Buffer.from(data))
  })

  // Each tile holds eight of the original point pages. Equal spatial keys
  // can cross a tile boundary, so refine both bounds inside the chosen tile.
  function boundary(value, inclusive) {
    const before = key => inclusive ? key <= value : key < value
    let lo = 0, hi = keys.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (before(keys[mid])) lo = mid + 1
      else hi = mid
    }
    if (!lo) return 0
    const tile = get(lo - 1)
    let i = 0
    while (i < tile.count && before(tile.key(i))) i++
    return 8 * (lo - 1) + i
  }
  return {
    count,
    begin: key => Math.max(0, boundary(key, false) - 1),
    end: key => boundary(key, true),
    read: page => get(page >>> 3).read(page % 8),
    names(page, ...ids) {
      const { names } = get(page >>> 3)
      return ids.map((id, i) => names[i].get(id))
    },
    close() {},
  }
}

export function bucket(key) {
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash, 131) + key.charCodeAt(i)
  return hash & 511
}

// Each fixed-size range begins with the same verified street directory,
// followed by four city buckets. Only the directory persists on disk.
const addressFile = "v4/houses/lookup-6f4a5ab8305935b5.bin"
const stride = 540824
const directorySize = 483746

export async function addressDirectory(city, download) {
  const group = bucket(city) >>> 2
  const bytes = Buffer.from(await download(addressFile, { offset: group * stride, length: stride }))
  return { group, directory: bytes.subarray(0, directorySize), buckets: bytes.subarray(directorySize) }
}

export function cities(offsets, count, download, context, initial) {
  const extents = new Uint8Array(count * 2)
  const load = pages(32, context, async id => {
    const group = id >>> 2
    const start = offsets[id] - offsets[group * 4]
    const length = offsets[id + 1] - offsets[id]
    const data = group === initial?.group
      ? initial.buckets.subarray(start, start + length)
      : await download(addressFile, { offset: group * stride + directorySize + start, length })
    const rows = JSON.parse(zstdDecompressSync(data, { maxOutputLength: 1 << 20 }))
    const byName = new Map()
    for (const [key, city, name, start, span] of rows) {
      if (!byName.has(key)) byName.set(key, [])
      byName.get(key).push([city, name])
      extents[city] = start
      extents[city + count] = span
    }
    return byName
  })
  function get(key) {
    const matches = load(bucket(key)).get(key)
    if (!matches) return
    if (matches.length === 1) return matches[0][0]
    const names = context.getStore().cityNames ??= new Map()
    return matches.map(([id, name]) => {
      names.set(id, name)
      return id
    })
  }
  return { get, has: key => get(key) !== undefined, value: id => context.getStore().cityNames.get(id), extents, close() {} }
}
