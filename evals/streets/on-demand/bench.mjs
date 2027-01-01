import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { open } from "./index.mjs"

const panels = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse)
const maxBytes = process.env.MAX_BYTES === undefined ? undefined : Number(process.env.MAX_BYTES)
const disk = await open({ offline: true })
const directions = ["forward", "reverse", "town"]

for (const [i, direction] of directions.entries()) {
  const reverseOnly = direction === "reverse"
  const method = reverseOnly ? "reverseGeocode" : "geocode"
  const shared = await open({ reverseOnly, cache: false, maxBytes })

  for (const [index, { id, lat, lon, q }] of panels[i].entries()) {
    const args = reverseOnly ? [lat, lon] : [q]
    const expected = disk[method](...args)
    const cold = await open({ reverseOnly, cache: false, maxBytes })
    assert.deepEqual(cold.stats(), { gets: 0, bytes: 0 })
    async function measure(db, phase) {
      const before = db.stats()
      const start = performance.now()
      const actual = await db[method](...args)
      const ms = performance.now() - start
      const after = db.stats()
      assert.deepEqual(actual, expected, id)
      const gets = after.gets - before.gets
      const bytes = after.bytes - before.bytes
      if (maxBytes !== undefined) assert.ok(bytes <= maxBytes, id)
      console.log(JSON.stringify({ id, direction, phase, ms, gets, bytes }))
    }
    // Alternate the order to spread any edge-cache advantage.
    if (index % 2 === 0) await measure(cold, "cold")
    await measure(shared, "shared")
    await measure(shared, "repeat")
    if (index % 2 === 1) await measure(cold, "cold")
    cold.close()
  }
  shared.close()
}
disk.close()
