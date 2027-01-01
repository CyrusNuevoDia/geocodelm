import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { openRemote } from "../../../datasets/v1/reader/reader.mjs"
import { open } from "./index.mjs"
import { httpBucket } from "./http.mjs"

const panels = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse)
const disk = await open({ offline: true })
const bucket = httpBucket()
const record = row => console.log(JSON.stringify(row))

try {
  for (const [i, direction] of ["forward", "reverse"].entries()) {
    const reverseOnly = direction === "reverse"
    const readers = { offline: disk }
    for (const name of ["original", "on-demand", "cached"]) {
      const start = performance.now()
      const reader = name === "original" ? await openRemote(bucket, { reverseOnly }) : await open({ bucket, reverseOnly })
      record({ direction, name, phase: "startup", ms: performance.now() - start, ...reader.stats() })
      if (name === "cached") reader.close()
      else readers[name] = reader
    }
    for (const [index, { id, lat, lon, q }] of panels[i].entries()) {
      const method = reverseOnly ? "reverseGeocode" : "geocode"
      const args = reverseOnly ? [lat, lon] : [q]
      const order = index % 2 ? ["original", "on-demand"] : ["on-demand", "original"]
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
    readers.original.close()
    readers["on-demand"].close()
  }
} finally {
  disk.close()
}
