// Invoked by check-world.py. Exercise the actual serving API with source rows.
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { zstdDecompressSync } from "node:zlib"
import { plain } from "./names.mjs"
import { openWorld } from "./world.mjs"

const [dir, edgeDir] = process.argv.slice(2)
const world = openWorld(dir)
const { counts, page } = world.meta
const { samples, digests, reference } = JSON.parse(readFileSync(0))
const baseline = reference && openWorld(reference)
const empty = {}
for (const field of ["number", "street"]) {
  const hash = createHash("sha256")
  const file = join(dir, field)
  const starts = JSON.parse(readFileSync(file + ".json"))
  const index = readFileSync(file + ".idx")
  const data = readFileSync(file + ".bin")
  const offset = i => Number(index.readBigUInt64LE(16 * i + 8))
  let last = Buffer.alloc(0), id = 0
  empty[field] = []
  assert.equal(starts.length, Math.ceil(counts[field] / page))
  for (let i = 0; i < starts.length; i++) {
    const labels = JSON.parse(zstdDecompressSync(data.subarray(offset(i), offset(i + 1))))
    assert.equal(labels.length, Math.min(page, counts[field] - id))
    for (const label of labels) {
      let key = plain(label)
      if (field === "number" && /^\d{1,9}$/.test(key)) key = key.padStart(10, "0")
      if (id % page === 0) assert.equal(starts[i], key)
      const bytes = Buffer.from(key)
      assert(last.compare(bytes) <= 0, JSON.stringify([last.toString(), label, key]))
      last = bytes
      if (label && !key) empty[field].push(id)
      hash.update(key + "\n")
      id++
    }
  }
  assert.equal(hash.digest("hex"), digests[field].digest, field + " fold differs from Python")
  assert.deepEqual(empty[field], digests[field].empty)
}

const sameAddress = (a, b) => ["street", "place", "number", "city", "postcode"].every(key => a[key] === b[key])
const results = {}
let maxError = 0
for (const { kind, record, ids, original, absent, replacements, preserved } of samples) {
  const stats = results[kind] ??= { rows: 0, geo: 0, first: 0, forward: 0, multiple: 0, city: 0 }
  const { lon, lat, street, place, number, city } = record
  const match = row => Object.keys(record).every(key => row[key] === record[key])
  function check(hits) {
    if (absent) assert.equal(hits.filter(match).length, replacements, JSON.stringify({ kind, record }))
    else assert(hits.some(match), JSON.stringify({ kind, record }))
  }
  check(ids.map(world.get))
  stats.rows++
  if (preserved) stats.preserved = (stats.preserved || 0) + 1
  if (replacements) stats.recreated = (stats.recreated || 0) + 1
  if (!absent) {
    const near = world.reverse(...original, Infinity, Math.max(0.01, (world.meta.quantum || 1) / 100))
    const hit = near.find(row => row.lon === lon && row.lat === lat && sameAddress(row, record))
    assert(hit, JSON.stringify({ kind, record, original }))
    maxError = Math.max(maxError, hit.distance)
    if (near.some(match)) stats.geo++
    if (match(near[0])) stats.first++
    if (baseline) {
      const [first] = baseline.reverse(...original, 1, 0.01)
      const same = sameAddress(near[0], first) && near[0].node === first.node
      if (same) stats.sameFirst = (stats.sameFirst || 0) + 1
    }
  }
  if (plain(street || place) && plain(number)) {
    const hits = world.addresses(street || place, number)
    check(hits)
    stats.forward++
    if (hits.length > 1) stats.multiple++
    if (city && !absent) {
      const local = world.addresses(street || place, number, false, Infinity, city)
      assert.deepEqual(local, hits.filter(row => row.city === city))
      stats.city++
    }
  }
}
world.close()
baseline?.close()

const edge = openWorld(edgeDir)
const repeated = edge.addresses("STRASSE", "007")
assert.equal(repeated.length, 2050)
assert.equal(new Set(repeated.map(row => row.lon)).size, repeated.length)
assert.deepEqual(edge.addresses("stras", "7", true), repeated)
// N000 and N255 share the same one-byte hint. Each city has to be verified.
for (const city of ["N000", "N255"]) {
  assert.deepEqual(edge.addresses("STRASSE", "7", false, Infinity, city), repeated.filter(row => row.city === city))
}
assert.equal(edge.reverse(-179.9999, 0, 1, 30)[0]?.number, "1")
assert.equal(edge.reverse(0.00499, 1, 1, 5)[0]?.number, "2")
assert.equal(edge.reverse(0, -90, 1, 1)[0]?.number, "3")
assert.equal(edge.reverse(0, 89.9995, 1, 100)[0]?.number, "4")
// Identical house numbers at one point can have different postcodes.
const variants = edge.reverse(10, 20, 5, 0.01)
assert.deepEqual(variants.map(row => row.postcode).sort(), ["10001", "10002"])
edge.close()
console.log(JSON.stringify({ maxError, results, repeated: repeated.length }))
