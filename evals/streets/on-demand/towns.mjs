import { zstdDecompressSync } from "node:zlib"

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
  for (const { q, prefix, typo } of lookups) {
    if (!typo) {
      add(index.all, q, prefix)
      continue
    }
    const k = Math.min(5, Math.floor(q.length / 2))
    // A single edit leaves either end unchanged. When an even-length
    // name swaps the two middle characters, the index also includes it
    // under the transposed prefix.
    const shared = q.slice(0, Math.floor((q.length - 1) / 2))
    const lo = lower(index.all, shared)
    const hi = lower(index.all, shared + "\uffff")
    if (hi - lo <= 2) add(index.all, shared)
    else {
      add(index.all, q, prefix)
      add(index.left, k + q.slice(0, k), false)
    }
    add(index.right, k + q.slice(-k), false)
  }
  return pages
}

export function townPages(index, download, context) {
  const cache = new Map()
  // A query can outlive an eviction when other requests run concurrently.
  // Keep its pages pinned until the synchronous scorer finishes.
  function pin() {
    const current = context.getStore()
    return current.pages ??= new Map()
  }

  function rows(lookups) {
    const pinned = pin()
    const pages = plan(index, lookups)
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
    const bytes = Buffer.from(await download("v3/towns/lookup-3eec432a3e506d64.bin", { offset, length: end - offset }))
    if (bytes.length !== end - offset) throw Error("Truncated town range")
    const pinned = pin()
    for (const [start, stop] of blocks) {
      const block = bytes.subarray(start - offset, stop - offset)
      const page = JSON.parse(zstdDecompressSync(block, { maxOutputLength: 1 << 20 }))
      pinned.set(start, page)
      cache.set(start, page)
      if (cache.size > 256) cache.delete(cache.keys().next().value)
    }
  }

  return { header: index.header, rows, fill }
}
