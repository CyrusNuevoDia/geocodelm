import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { openRemote } from "../../../datasets/v3/reader/parallel.mjs"
import { open } from "./index.mjs"
import { directory } from "./directory.mjs"
import { httpBucket } from "./http.mjs"

const panels = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse)
const disk = await open({ offline: true })
const bucket = httpBucket()
const record = row => console.log(JSON.stringify(row))

// Compare against the previous parallel reader on the same hostname.
async function baseline(reverseOnly) {
  const hash = reverseOnly ? "3d0533779d244ed2" : "85db911fade9612f"
  const response = await bucket.get("v1/houses/start-" + hash + ".br")
  const bytes = Buffer.from(await response.arrayBuffer())
  const { spans } = directory(bytes)
  const stats = { gets: 1, bytes: bytes.length }
  async function get(key, { range }) {
    const start = Number(key.slice(-2)) * 128 * 1024 * 1024 + range.offset
    const span = spans.find(s => start >= s.start && start + range.length <= s.start + s.data.length)
    if (span) {
      const offset = start - span.start
      return { range, arrayBuffer: () => span.data.subarray(offset, offset + range.length) }
    }
    stats.gets++
    stats.bytes += range.length
    return bucket.get("v1/houses/" + key.split("/").at(-1), { range })
  }
  const db = await openRemote({ get }, { reverseOnly })
  return { ...db, stats: () => ({ ...stats }) }
}

try {
  for (const [i, direction] of ["forward", "reverse", "town"].entries()) {
    const reverseOnly = direction === "reverse"
    const readers = { offline: disk }
    for (const name of ["v1", "v3", "cached"]) {
      const start = performance.now()
      const reader = name === "v1" ? await baseline(reverseOnly) : await open({ bucket, reverseOnly })
      record({ direction, name, phase: "startup", ms: performance.now() - start, ...reader.stats() })
      if (name === "cached") reader.close()
      else readers[name] = reader
    }
    for (const [index, { id, lat, lon, q }] of panels[i].entries()) {
      const method = reverseOnly ? "reverseGeocode" : "geocode"
      const args = reverseOnly ? [lat, lon] : [q]
      const order = index % 2 ? ["v1", "v3"] : ["v3", "v1"]
      let reference
      for (const name of ["offline", ...order]) {
        const db = readers[name]
        for (const phase of ["lookup", "repeat"]) {
          const before = db.stats?.()
          const start = performance.now()
          const result = await db[method](...args)
          const ms = performance.now() - start
          const after = db.stats?.()
          if (name === "offline" && phase === "lookup") reference = result
          else assert.deepEqual(result, reference, id)
          record({ id, direction, name, phase, ms, gets: after ? after.gets - before.gets : 0, bytes: after ? after.bytes - before.bytes : 0 })
        }
      }
    }
    readers.v1.close()
    readers.v3.close()
  }
} finally {
  disk.close()
}
