import { zstdDecompressSync } from "node:zlib"
import { hash } from "./keys.mjs"
import { pages } from "./tiles.mjs"

export function primaryNames(download, context) {
  const stride = 6256
  const load = pages(16, context, async id => {
    const range = { offset: stride * id, length: stride }
    const block = Buffer.from(await download("v6/houses/names-5f97377d8a1bc8ad.bin", range))
    const raw = zstdDecompressSync(block.subarray(2, 2 + block.readUInt16LE()), { maxOutputLength: 1 << 20 })
    return new Map(JSON.parse(raw))
  })
  return input => load(hash(input) % 8192).get(input)
}

export class TownMiss extends Error {
  constructor(ranges) {
    super("Town pages required")
    this.ranges = ranges
  }
}

// Start one page before the first boundary at or after the key. A run of
// identical names can begin on the previous page and cross several more.
function lower(table, key) {
  let lo = 0, hi = table.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (table[mid][0] < key) lo = mid + 1
    else hi = mid
  }
  return lo
}

function plan(index, lookups) {
  const pages = new Map()
  function add(table, key, prefix = true) {
    const first = Math.max(0, lower(table, key) - 1)
    const end = lower(table, key + (prefix ? "\uffff" : "\0"))
    for (let i = first; i < end; i++) pages.set(table[i][1], table[i + 1][1])
  }
  for (const { q, prefix, typo, mustCC } of lookups) {
    if (!typo) {
      if (mustCC) add(index.local, mustCC + q, prefix)
      else add(index.all, q, prefix)
      continue
    }
    // Within a required country, a single prefix scan covers both the
    // exact matches and the typo candidates that share the start.
    const shared = Math.floor((q.length - 1) / 2)
    if (mustCC) {
      const suffix = q.length === 4 ? 2 : 3
      add(index.local, mustCC + q.slice(0, Math.max(2, shared)))
      add(index.endings, mustCC + suffix + q.slice(-suffix), false)
      continue
    }

    // Worldwide, switch broad scans to the length-specific prefix table.
    // A single edit preserves one end, except for a swap across the
    // midpoint. The builder indexes those swaps on one side too.
    const k = Math.min(5, Math.floor(q.length / 2))
    const start = q.slice(0, shared)
    const lo = lower(index.all, start)
    const hi = lower(index.all, start + "\uffff")
    if (hi - lo <= 2) add(index.all, start)
    else {
      add(index.all, q, prefix)
      add(index.left, k + q.slice(0, k), false)
    }
    const suffix = q.length === 5 ? 3 : k
    add(index.right, suffix + q.slice(-suffix), false)
  }
  return pages
}

export function townPages({ header, tables, file }, download, context) {
  let offset = 0
  for (const [name, [keys, lengths]] of Object.entries(tables)) {
    const table = keys.split("\n").map((key, i) => {
      const start = offset
      offset += lengths[i] * 256
      return [key, start]
    })
    table.push(["", offset])
    tables[name] = table
  }
  const cache = new Map()
  // A query can outlive an eviction when other requests run concurrently.
  // Keep its pages pinned until the synchronous scorer finishes.
  function pin() {
    const current = context.getStore()
    return current.pages ??= new Map()
  }

  function rows(lookups) {
    const pinned = pin()
    const pages = plan(tables, lookups)
    const missing = []
    for (const [offset, end] of [...pages].sort((a, b) => a[0] - b[0])) {
      if (pinned.has(offset)) continue
      const hit = cache.get(offset)
      if (hit) {
        cache.delete(offset)
        cache.set(offset, hit)
        pinned.set(offset, hit)
        continue
      }
      const previous = missing.at(-1)
      if (previous && offset - previous.end <= 8192) {
        previous.end = end
        previous.blocks.push([offset, end])
      } else missing.push({ offset, end, blocks: [[offset, end]] })
    }
    if (missing.length) throw new TownMiss(missing)
    const result = new Map()
    for (const offset of pages.keys()) {
      const page = pinned.get(offset)
      for (const row of page) result.set(row[0], row)
    }
    return [...result.values()].sort((a, b) => a[0] - b[0])
  }

  async function fill({ offset, end, blocks }) {
    const bytes = Buffer.from(await download("v5/towns/" + file, { offset, length: end - offset }))
    if (bytes.length !== end - offset) throw Error("Truncated town range")
    const pinned = pin()
    for (const [start, stop] of blocks) {
      const block = bytes.subarray(start - offset, stop - offset)
      const frame = block.subarray(2, 2 + block.readUInt16LE())
      const page = JSON.parse(zstdDecompressSync(frame, { maxOutputLength: 1 << 20 }))
      pinned.set(start, page)
      cache.set(start, page)
      if (cache.size > 256) cache.delete(cache.keys().next().value)
    }
  }

  return { header, rows, fill }
}
