import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { open } from "./index.mjs"

const maxBytes = process.env.MAX_BYTES === undefined ? undefined : Number(process.env.MAX_BYTES)

async function time(db, method, args) {
  const before = db.stats()
  const start = performance.now()
  const result = await db[method](...args)
  const ms = performance.now() - start
  const after = db.stats()
  return { result, ms, gets: after.gets - before.gets, bytes: after.bytes - before.bytes }
}

// A fresh reader can still reuse the HTTP connection pool. A separate
// process also pays for a new connection, without timing Node startup.
if (process.argv[2] === "--single") {
  const { method, args } = JSON.parse(readFileSync(0, "utf8"))
  const db = await open({ cache: false, maxBytes })
  console.log(JSON.stringify(await time(db, method, args)))
  db.close()
} else {
  await run()
}

async function run() {
  const panels = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse)
  const disk = await open({ offline: true })
  const directions = ["forward", "reverse", "town"]

  for (const [i, direction] of directions.entries()) {
    const reverseOnly = direction === "reverse"
    const method = reverseOnly ? "reverseGeocode" : "geocode"
    const shared = await open({ reverseOnly, cache: false, maxBytes })

    for (const [index, { id, lat, lon, q }] of panels[i].entries()) {
      const args = reverseOnly ? [lat, lon] : [q]
      const expected = disk[method](...args)
      function report(phase, { result, ms, gets, bytes }) {
        assert.deepEqual(result, expected, id)
        if (maxBytes !== undefined) assert.ok(bytes <= maxBytes, id)
        console.log(JSON.stringify({ id, direction, phase, ms, gets, bytes }))
      }
      if (process.env.FRESH_CONNECTION) {
        const record = execFileSync(process.execPath, [process.argv[1], "--single"], {
          input: JSON.stringify({ method, args }), encoding: "utf8",
        })
        report("connect", JSON.parse(record))
        continue
      }
      const cold = await open({ reverseOnly, cache: false, maxBytes })
      assert.deepEqual(cold.stats(), { gets: 0, bytes: 0 })
      // Alternate the order to spread any edge-cache advantage.
      if (index % 2 === 0) report("cold", await time(cold, method, args))
      report("shared", await time(shared, method, args))
      report("repeat", await time(shared, method, args))
      if (index % 2 === 1) report("cold", await time(cold, method, args))
      cold.close()
    }
    shared.close()
  }
  disk.close()
}
