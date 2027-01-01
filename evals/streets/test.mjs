import assert from "node:assert/strict"
import { prepare } from "./match.mjs"
import { open } from "./search.mjs"
function make(cc, names) {
  const numbers = names.flatMap(() => [10, 10, 12, 14])
  const d = {
    names,
    city: { cc },
    starts: Array.from({ length: names.length + 1 }, (_, i) => 4 * i),
    suffixes: ["", "A"],
    postcodes: [""],
    numbers,
    suffix: numbers.map((n, i) => +(i % 4 === 1)),
    postal: numbers.map(() => 0),
    source: numbers.map(() => 1),
    lat: numbers.map((n, i) => 42 + i / 8000),
    lon: numbers.map((n, i) => 8 + Math.floor(i / 4) / 100),
  }
  return prepare(open(d))
}
const english = make("US", ["East Maple Street", "West Maple Avenue", "Maple Street", "Maple Avenue"])
assert.equal(english("E Maple St", "10A"), 1)
assert.equal(english("Maple Ave West", "10A"), 5)
assert.equal(english("Maple Ave", "10a"), 13)
assert.equal(english("Maple Street", "10"), 8)
assert.equal(english("Maple Street", "14B"), 11)
assert.equal(english("", ""), -1)
assert.equal(english("ZZZZZZZZZ", "10"), -1)
assert.equal(make("RS", ["DRUŽBA"])("Дружба", "10A"), 1)
assert.equal(make("BE", ["Rue Bleue"])("Rue Bleue - Blauwstraat", "10A"), 1)
assert.equal(make("ES", ["AVENIDA SOL"])("Avenida del Sol", "10A"), 1)
assert.equal(make("NZ", ["River Road"])("River Road", "3/14"), 3)
assert.equal(make("CZ", ["Modrá"])("Modrá", "10/12"), 0)
assert.equal(make("CA", ["Maple Avenue"])("Maple Avenue", "3-12"), 2)
assert.equal(make("FR", ["Rue du Stade"])("Rue du Stade", "10bis"), 0)
console.log("14 matcher smoke tests passed")

import { encode, decode } from "./codec.mjs"
import { metres, spatial } from "./search.mjs"
import { prepare as reverse } from "./reverse.mjs"
import { numberKey, streetKey } from "./names.mjs"

assert.equal(streetKey("US", "West 42nd Street"), streetKey("US", "W 42 St"))
assert.equal(numberKey("FR", "025 bis"), "25b")
assert.notEqual(numberKey("US", "2-4"), numberKey("US", "24"))
assert.notEqual(numberKey("NZ", "2/4"), numberKey("NZ", "24"))
// The long run of apartments at one coordinate is a regression for
// direction-vector underflow just before a car-sized or larger jump.
const n = 720
const data = {
  city: { id: 5, name: "Hillside", cc: "US" },
  names: ["Oak Lane", "東街"],
  starts: [0, 710, n],
  numbers: new Int32Array(n).fill(-1),
  suffixes: ["", ...Array.from({ length: n }, (_, i) => "A" + i)],
  suffix: Uint32Array.from({ length: n }, (_, i) => i + 1),
  postal: new Uint32Array(n),
  postcodes: ["", "003"],
  source: Uint8Array.from({ length: n }, (_, i) => 1 + (i % 3)),
  lat: new Float64Array(n).fill(25.17048),
  lon: new Float64Array(n).fill(121.443969),
}
data.lon[0] -= 0.001
data.lat[0] -= 0.002
data.lon[665] += 0.2
data.lat[665] += 0.19
data.lon[666] += 0.05
data.postal[665] = 1
data.numbers.set([0, 2, 4, 6, 8, 13, 9, 5, 1, -1], 710)
for (const tolerance of [0.1, 0.5, 2, 5, 15, 20, 50, 80, 99, 102, 110]) {
  const b = encode(data, tolerance)
  const decoded = decode(b)
  assert.deepEqual(encode(data, tolerance), b)
  for (const key of Object.keys(data)) {
    if (!["lat", "lon"].includes(key)) assert.deepEqual(decoded[key], data[key])
  }
  for (let i = 0; i < n; i++) assert(metres(decoded.lon[i], decoded.lat[i], data.lon[i], data.lat[i]) <= tolerance)
  b[b.length - 1] ^= 1
  assert.throws(() => decode(b), /Corrupt/)
}
const rounded = { ...data }
for (const k of ["lon", "lat"]) rounded[k] = data[k].map((v) => Math.round(v * 1e6) / 1e6)
assert.deepEqual(decode(encode(rounded, 0)), rounded)
for (const radius of [0.5, 1, 2]) {
  const decoded = decode(encode(rounded, radius))
  for (const i of [1, 2, 3, 4, 710]) {
    assert.equal(decoded.lon[i], rounded.lon[i])
    assert.equal(decoded.lat[i], rounded.lat[i])
  }
}
const table = decode(encode(data, 0.5))
const idx = open(table),
  grid = spatial(table)
const nearby = reverse(idx, grid)
assert.equal(prepare(idx)("Oak Ln", "A665"), 665)
assert.equal(idx.get(665).postcode, "003")
assert.equal(grid.nearest(data.lon[665], data.lat[665]), 665)
assert.equal(nearby(data.lon[665], data.lat[665]).house, 665)
assert.equal(nearby(5, 42).house, -1)
assert.equal(idx.get(-1), null)
const duplicates = open({ ...table, numbers: new Int32Array(n).fill(2), suffix: new Uint32Array(n) })
assert.equal(duplicates.choices(3)[0], 3)
assert.equal(duplicates.choices(3, "003")[0], 665)
assert.deepEqual(duplicates.choices(-1), [])
console.log("City codec, address and GPS tests passed")

// Multiple records for one address should combine when the fix is noisy,
// without displacing an exact fix on a different house.
const entrances = {
  ...rounded,
  names: ["Main Street"],
  starts: [0, 3],
  numbers: Int32Array.from([4, 8, 8]),
  suffixes: [""],
  suffix: new Uint32Array(3),
  postal: new Uint32Array(3),
  source: new Uint8Array(3).fill(2),
  lon: Float64Array.from([0, 0.00008, -0.00008]),
  lat: new Float64Array(3),
}
const locate = reverse(open(entrances), spatial(entrances))
assert.equal(locate(0, 0).house, 0)
assert.equal(entrances.numbers[locate(0, 0, 10).house], 8)
assert.equal(locate(0, 0).house, 0)

import { collect } from "./data.mjs"
const merged = collect({ id: 1, name: "Example", cc: "US", y: 35 }, ["reg", "photon"], (_, layer, emit) => {
  if (layer === "reg") {
    emit("N MAIN ST", "010", "12345", 45, 35000000)
    emit("N MAIN ST", "12", "12345", 41, 35000050)
    return
  }
  emit("North Main Street", "10", "", 40, 35000000)
  emit("North Main Street", "14", "", 30, 35000100)
  emit("N Main St", "16", "", 32, 35000300)
})
assert.deepEqual(merged.names, ["North Main Street"])
assert.equal(merged.numbers.length, 4)
const model = open(decode(encode(merged, 2)))
const first = model.get(model.find("N Main St", "10"))
assert.equal(first.number, "10")
assert.equal(first.postcode, "12345")
assert.equal(first.street, "North Main Street")
