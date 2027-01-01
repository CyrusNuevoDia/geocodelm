// Evaluation only. Send candidates from the frozen indexes to availability.py over a pipe.
// This process sees the blind reverse input only. Keep all labels from future out.
import assert from "node:assert/strict"
import { once } from "node:events"
import { fstatSync, readFileSync } from "node:fs"
import { openWorld } from "./world.mjs"
import { openRegisters } from "./registers.mjs"
import { hash, json, serviceIdentity } from "./identity.mjs"
import { root } from "./data.mjs"

assert(fstatSync(1).isFIFO(), "Run via availability.py")
const world = root + "/atlas"
const towns = root + "/towns"
const national = root + "/national"
const osm = serviceIdentity(world, towns)
const augmented = serviceIdentity(world, towns, national)

const input = readFileSync(root + "/fresh/reverse.jsonl")
const rows = input.toString("utf8").trimEnd().split("\n").map(JSON.parse)
// Sort by small latitude bands for page locality. The evaluator verifies all
// original ordinals and opaque IDs before joining the two endpoints.
rows.forEach((r, i) => (r.ordinal = i))
rows.sort((a, b) => Math.floor(100 * a.lat) - Math.floor(100 * b.lat) || a.lon - b.lon)
const atlas = openWorld(world)
const registers = openRegisters(national)
const countries = Object.values(json(national + "/catalog.json"))
const header = {
  osm,
  augmented,
  inputSHA256: hash(input),
  n: rows.length,
  node: process.version,
  atlasPoints: atlas.meta.counts.points,
  registerFiles: countries.length,
  registerPoints: countries.reduce((n, c) => n + c.points, 0),
}

// The extra centimetre protects the boundary. Python rescales to exactly 100 m
// with rivals.distance before checking any label.
function near(db, lon, lat) {
  return db.reverse(lon, lat, Infinity, 100.01).map((h) => [h.lon, h.lat, h.number, h.street])
}

let batch = JSON.stringify(header) + "\n"
try {
  for (const { ordinal, id, lon, lat } of rows) {
    batch += JSON.stringify([ordinal, id, near(atlas, lon, lat), near(registers, lon, lat)]) + "\n"
    if (batch.length >= 256 * 1024) {
      if (!process.stdout.write(batch)) await once(process.stdout, "drain")
      batch = ""
    }
  }
  process.stdout.write(batch)
} finally {
  atlas.close()
  registers.close()
}
