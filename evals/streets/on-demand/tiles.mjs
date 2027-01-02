import { zstdDecompressSync } from "node:zlib"

export class PageMiss extends Error {
  constructor(load) {
    super("Map page required")
    this.load = load
  }
}

// The scorer is synchronous. Pin its pages across retries even when another
// lookup evicts them from the shared reader cache.
export function pages(capacity, context, load, maxBytes = Infinity) {
  let bytes = 0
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
      if (cache.has(id)) return
      const size = page.byteLength ?? 0
      if (size > maxBytes) return
      cache.set(id, page)
      bytes += size
      while (cache.size > capacity || bytes > maxBytes) {
        const [key, oldest] = cache.entries().next().value
        bytes -= oldest.byteLength ?? 0
        cache.delete(key)
      }
    })
  }
}

function decode(bytes) {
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
const files = [
  [102400, 974507373, "695268d1860689df"],
  [71680, 662353423, "a657e273a2a5662c"],
  [40960, 338517699, "bf25c2c34de68737"],
  [0, 0, "8616c023de394bbd"],
]

export async function readTile(download, id, offset, length) {
  const [, base, name] = files.find(([first]) => first <= id)
  const data = await download("v5/houses/tiles-" + name + ".bin", { offset: offset - base, length })
  return decode(Buffer.from(data))
}

export function tiles([keys, offsets], count, download, context) {
  const get = pages(64, context, id => readTile(download, id, offsets[id], offsets[id + 1] - offsets[id]))

  // Equal spatial keys can cross a tile boundary. Refine both bounds
  // inside the chosen two-page tile.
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
    return 2 * (lo - 1) + i
  }
  return {
    count,
    begin: key => Math.max(0, boundary(key, false) - 1),
    end: key => boundary(key, true),
    read: page => get(page >>> 1).read(page % 2),
    names(page, ...ids) {
      const { names } = get(page >>> 1)
      return ids.map((id, i) => names[i].get(id))
    },
    close() {},
  }
}

function bucket(key) {
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash, 131) + key.charCodeAt(i)
  return hash & 511
}

export function cities(offsets, count, download, context) {
  const extents = new Uint8Array(count * 2)
  const load = pages(32, context, async id => {
    const offset = offsets[id]
    const length = offsets[id + 1] - offset
    const data = await download("v7/houses/cities-5f89d6ca5031a9bf.bin", { offset, length })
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
