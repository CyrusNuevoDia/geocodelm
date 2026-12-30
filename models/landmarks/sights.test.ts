import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { joined, parted, type Kind } from "./format.ts"
import { openIndex, openSights, openWords, type Sights } from "./index.ts"

const read = (file: string) => new Uint8Array(readFileSync(new URL(`./dist/${file}.bin`, import.meta.url)))
const words = openWords(read("words").buffer)
const rare = read("rare")
assert.equal(new TextDecoder().decode(rare.subarray(0, 4)), "PR28")
assert.deepEqual(openIndex(read("index").buffer).countries(words.spans("Millau Viaduct")), [{ country: "FR", covered: 1 }])
assert.deepEqual(openIndex(read("index").buffer).countries(words.spans("Eiffel Tower")), [{ country: "FR", covered: 1 }])

// A supplemental route is a short list. Only a verified name can survive it.
for (const [query, country] of [["Denzū-in", "JP"], ["Zamek Patras", "GR"]]) {
  const spans = words.spans(query)
  const routes = openIndex(rare.buffer).countries(spans)
  const verified = routes.filter(r => {
    const path = ["IN", "RU", "US"].includes(r.country) ? "apart/" + r.country : r.country
    return openSights(read(path), words.keyOf).find([spans[0]], 1, true).length
  })
  assert.deepEqual(verified, [{ country, covered: 1 }])
}

function open(file: string) {
  const bytes = read(file)
  const start = performance.now()
  const sights = openSights(bytes, words.keyOf)
  const ms = performance.now() - start
  console.log(`open ${file}: ${ms.toFixed(3)} ms`)
  assert.ok(ms < 1)
  return sights
}

const fr = open("FR"), us = open("apart/US"), jp = open("JP")
const wrapped = joined(new Uint8Array([1, 2]), read("FR"))
const { pack, sights } = parted(wrapped)
assert.ok(sights)
assert.notEqual(pack, wrapped)
assert.notEqual(sights.buffer, wrapped)
assert.notEqual(pack, sights.buffer)
assert.deepEqual([...new Uint8Array(pack)], [1, 2])
const displayOnly = openSights(sights, () => assert.fail("display queries should skip alias hashing"))
assert.equal(displayOnly.suggest("TÔWER", 1)[0].name, "Eiffel Tower")
assert.equal(displayOnly.nearby(48.8584, 2.2945)[0].name, "Eiffel Tower")

// Complete ordered matches from the original reader, including partial spans and alias ties.
function parity(country: Sights, query: string, rows: [string, number, number, number, Kind, number, number, number?, string?][]) {
  assert.deepEqual(country.find(words.spans(query)), rows.map(([name, lat, lng, views, kind, lead, words, covered = 1, rest = ""]) => ({
    name, lat, lng, views, kind, lead, words, covered, rest, alike: 1, common: false, short: false,
  })), query)
}

parity(fr, "Eiffel Tower", [["Eiffel Tower", 48.858000000000004, 2.294000000000011, 22, "sight", 20, 2]])
parity(fr, "Louvre", [
  ["Louvre Museum", 48.861999999999995, 2.3360000000000127, 20.5, "sight", 2.125, 1],
  ["Louvre Palace", 48.861999999999995, 2.3360000000000127, 18.375, "sight", -2.125, 1],
  ["Musée des Arts Décoratifs", 48.864000000000004, 2.334000000000003, 15.375, "sight", -5.125, 1],
])

function warm<T>(label: string, query: () => T, describe: (result: T) => string) {
  const result = query()
  const start = performance.now()
  for (let i = 0; i < 100; i++) query()
  const ms = (performance.now() - start) / 100
  console.log(`${label}: ${describe(result)} (${ms.toFixed(3)} ms warm mean)`)
  return { result, ms }
}

for (const [country, prefix, expected] of [
  [fr, "eiff", "Eiffel Tower"], [fr, "louv", "Louvre Museum"],
  [us, "statue of l", "Statue of Liberty"], [us, "golden gate", "Golden Gate Bridge"],
  [jp, "shibuya", "Shibuya"],
] as const) {
  const { result, ms } = warm(prefix, () => country.suggest(prefix), (rows) => rows[0].name)
  assert.equal(result[0].name, expected)
  assert.ok(ms < 5, prefix)
  if (prefix === "shibuya") {
    assert.ok(result.some((s) => s.name === "Shibuya Station"))
    assert.equal(result.filter((s) => s.name === "Shibuya Education Academy Shibuya Junior and Senior High School").length, 1)
  }
}
assert.equal(jp.suggest("shibuya", 1, { kinds: ["stop"] })[0].name, "Shibuya Station")
assert.equal(us.suggest("springfield", 1, { near: { lat: 44.05, lng: -123.02 } })[0].lng, -123.02199999999999)
assert.deepEqual(fr.suggest(" "), [])
assert.deepEqual(fr.suggest("eiff", 0), [])

for (const [country, lat, lng, name, distance] of [
  [fr, 48.8584, 2.2945, "Eiffel Tower", 0.058],
  [us, 40.6892, -74.0445, "Statue of Liberty", 0.098],
  [jp, 35.658, 139.702, "Shibuya Station", 0],
] as const) {
  const { result } = warm(`nearby(${lat}, ${lng})`, () => country.nearby(lat, lng), ([s]) => `${s.name} ${s.distanceKm} km`)
  assert.equal(result.length, 3)
  assert.equal(result[0].name, name)
  assert.equal(result[0].distanceKm, distance)
  assert.ok(country.nearby(lat, lng, { limit: 100 }).every((s) => s.kind !== "town" && s.kind !== "area" && s.distanceKm <= 2))
}
assert.deepEqual(fr.nearby(48.8584, 2.2945, { radiusMeters: 50 }), [])
assert.deepEqual(jp.nearby(35.658, 139.702, { kinds: ["area"], limit: 1 }).map((s) => s.name), ["Shibuya"])
assert.equal(us.nearby(51.542, -179.99, { radiusMeters: 75_000 })[0].name, "Amchitka")

parity(us, "Statue of Liberty", [
  ["Statue of Liberty", 40.69, -74.044, 21.75, "sight", 5.25, 2],
  ["Statue of Freedom", 38.890000000000015, -77.00999999999999, 16.5, "sight", -5.25, 2],
  ["Statue of Liberty National Monument", 40.69400000000002, -74.044, 15.875, "sight", -5.875, 2],
])
parity(jp, "Shibuya Station", [
  ["Shibuya Station", 35.658, 139.702, 17.75, "stop", 20, 2],
  ["Shibuya", 35.664, 139.69799999999998, 19, "area", 1.25, 1, 0.5, "station"],
  ["Shibuya Station", 35.658, 139.702, 17.75, "stop", -1.25, 1, 0.5, "station"],
  ["Shibuya", 35.66, 139.704, 16, "sight", -3, 1, 0.5, "station"],
  ["Shibuya", 35.653999999999996, 139.70999999999998, 12.75, "town", -6.25, 1, 0.5, "station"],
])
// Malformed, truncated, out-of-bounds, and cyclic PR28 tables must fail at open time.
assert.throws(() => openIndex(new ArrayBuffer(8)), RangeError)
assert.throws(() => openIndex(rare.slice(0, 20).buffer), RangeError)
{
  const cyclic = new Uint8Array(64)
  const v = new DataView(cyclic.buffer)
  v.setUint32(0, 0x38325250, true) // PR28
  v.setUint32(4, 2, true) // size = 2 countries
  v.setUint32(8, 0, true) // check = 0
  v.setUint32(12, 1, true) // group = 1 -> count = 2, root = 2
  cyclic.set(new TextEncoder().encode("FRDE"), 16)
  v.setUint16(20, 2, true) // root points to itself
  v.setUint16(22, 1, true)
  assert.throws(() => openIndex(cyclic.buffer), RangeError)
  v.setUint16(20, 99, true) // out-of-bounds child
  assert.throws(() => openIndex(cyclic.buffer), RangeError)
}

console.log("All sights checks passed")
