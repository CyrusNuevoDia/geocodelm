import { readFileSync } from "node:fs"
import { open } from "./index.mjs"

// One sequential stream per direction. Each reader starts empty and keeps its
// own pages. Leave connection setup, empty results and failures in the sample.
const panels = readFileSync(process.argv[2], "utf8").trim().split("\n").map(JSON.parse)
if (panels.length !== 2 || panels[0].length !== 4363 || panels[1].length !== 6000) {
  throw Error("Expected the full address and GPS panels from panel.py --full")
}
await Promise.all(panels.map(async (panel, i) => {
  const reverseOnly = i === 1
  const direction = reverseOnly ? "reverse" : "forward"
  const db = await open({ reverseOnly, cache: false })
  try {
    for (const { id, q, lat, lon } of panel) {
      const before = db.stats()
      const start = performance.now()
      let hits = [], error
      try {
        hits = reverseOnly ? await db.reverseGeocode(lat, lon) : await db.geocode(q)
      } catch (e) {
        error = e.message
      }
      const ms = performance.now() - start
      const after = db.stats()
      const gets = after.gets - before.gets
      const bytes = after.bytes - before.bytes
      console.log(JSON.stringify({ direction, id, hits, error, ms, gets, bytes }))
    }
  } finally {
    db.close()
  }
}))
