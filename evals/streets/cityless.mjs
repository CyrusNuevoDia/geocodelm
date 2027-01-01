// Reverse only. This process receives the same opaque IDs and E7 positions as replay.mjs.
import assert from "node:assert/strict"
import { closeSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { fileHash, hash, json, save, serviceIdentity } from "./identity.mjs"
import { openGeocoder } from "./query.mjs"
import { openRegisters } from "./registers.mjs"
import { openWorld } from "./world.mjs"

const root = "datasets/streets/scratch"
const dir = root + "/selection"
const design = json(new URL("./cityless.json", import.meta.url))
const name = process.argv[2]
assert(["osm", "augmented", "availability"].includes(name))
const world = root + "/atlas"
const towns = root + "/towns"
const national = name === "osm" ? undefined : root + "/national"
const identity = serviceIdentity(world, towns, national)
assert.equal(identity.modelSHA256, design.modelSHA256)
assert.equal(identity.dataSHA256, design.dataSHA256[national ? "augmented" : "osm"])

const input = readFileSync(dir + "/reverse.jsonl")
const rows = input.toString("utf8").trimEnd().split("\n").map(JSON.parse)
assert.equal(rows.length, 39963)
const file = dir + "/" + name + ".jsonl"
const fd = openSync(file + ".tmp", "w")
const census = name === "availability"
const geo = census ? openWorld(world) : openGeocoder(world, towns, national)
const registers = census ? openRegisters(national) : undefined
function near(db, lon, lat) {
  // availability.records applies the exact 100 m test on the evaluator side.
  return db.reverse(lon, lat, Infinity, 100.01).map((h) => [h.lon, h.lat, h.number, h.street])
}

let size = 0
try {
  for (const row of rows) {
    assert.deepEqual(Object.keys(row), ["id", "lon", "lat"])
    const { id, lon, lat } = row
    let response
    if (census) {
      response = [id, near(geo, lon, lat), near(registers, lon, lat)]
    } else {
      try {
        response = { id, hits: geo.reverse(lon, lat, 5) }
      } catch {
        response = { id, hits: [], error: "reverse failed" }
      }
    }
    const line = JSON.stringify(response) + "\n"
    size += Buffer.byteLength(line)
    assert(size < (census ? 1_600_000_000 : 250_000_000))
    writeFileSync(fd, line)
  }
} finally {
  closeSync(fd)
  geo.close()
  registers?.close()
}
renameSync(file + ".tmp", file)
save(dir + "/" + name + ".json", {
  ...identity,
  node: process.version,
  n: rows.length,
  inputSHA256: hash(input),
  outputSHA256: fileHash(file, rows.length),
  bytes: size,
})
