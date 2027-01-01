// Exercise the delivered files, including the interfaces the city benchmark
// doesn't call. No public or post-freeze benchmark examples are used here.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { pack, unpack, packRefs, unpackRefs, streetOf } from "./columns.mjs"
import { area, placeArea } from "./area.mjs"
import { decode } from "./codec.mjs"
import { openCity } from "./lookup.mjs"
import { openGeocoder } from "./query.mjs"
import { searchNumbers } from "./number-lists.mjs"
import { root } from "./data.mjs"
import { json, save } from "./metrics.mjs"
import { bounds, distanceKM, openWorld } from "./world.mjs"

function columns() {
  const data = Array.from({ length: 7 }, () => new Int32Array(1024))
  const [x, y, s, h, c, p, f] = data
  const starts = Uint32Array.from({ length: 201 }, (_, i) => i * 101)
  const local = new Int32Array(1024)
  for (let i = 0; i < x.length; i++) {
    x[i] = Math.round(-1e6 * Math.sin(i / 20))
    y[i] = Math.round(5e4 * Math.cos(i / 40))
    s[i] = i % 200
    h[i] = Math.floor(i / 75)
    c[i] = Math.floor(i / 32)
    p[i] = i % 3 ? 1 : 0
    f[i] = i % 11 ? i % 4 : 4 * (1 + 1800) + 3
    local[i] = i % 101
  }
  const encoded = pack(data)
  assert.deepEqual(unpack(encoded), data)
  encoded[2] ^= 2
  assert.throws(() => unpack(encoded), /Corrupt/)
  const refs = packRefs([h, s, local], starts)
  const [number, ord] = unpackRefs(refs, starts)
  assert.deepEqual(number, h)
  for (let i = 0; i < 1024; i++) {
    assert.equal(streetOf(starts, ord[i]), s[i])
    assert.equal(ord[i] - starts[s[i]], local[i])
  }
  refs[12] ^= 1
  assert.throws(() => unpackRefs(refs, starts), /Corrupt/)
  assert.equal(bounds(-179.9999, 0, 100).ranges.length, 2)
  assert.equal(bounds(12, 89.9999, 100).dx, 180)
  assert(distanceKM(179.9999, 0, -179.9999, 0) < 0.023)
}

function sampling() {
  const samples = json(join(root, "register-check/sample.json")).samples
  const expected = json(join(root, "register-check/audit.json"))
  const actual = JSON.parse(
    execFileSync(
      process.execPath,
      ["evals/streets/check-registers.mjs", join(root, "national"), join(root, "register-check/edges")],
      { input: JSON.stringify(samples) },
    ),
  )
  assert.deepEqual(actual.stats, expected.stats)
  assert.equal(actual.countries, 41)
  assert.equal(actual.shards, 64)
  return actual.stats
}

function parity() {
  const report = {}
  for (const [dir, n] of [
    ["forward", 12000],
    ["reverse", 5818],
  ]) {
    const rows = (name) =>
      readFileSync(join(root, "rivals", name, dir + ".jsonl"), "utf8")
        .trimEnd()
        .split("\n")
        .map(JSON.parse)
    const before = rows("earth"),
      after = rows("atlas")
    assert.equal(before.length, n)
    assert.equal(after.length, n)
    let hits = 0
    for (let i = 0; i < n; i++) {
      assert.equal(before[i].id, after[i].id)
      assert(!before[i].error && !after[i].error)
      assert.deepEqual(before[i].hits, after[i].hits)
      hits += after[i].hits.length
    }
    report[dir] = { n, hits }
  }
  return report
}

function countries() {
  const results = []
  const world = join(root, "atlas"),
    towns = join(root, "towns")
  const registers = join(root, "national")
  const selected = new Set(json(join(root, "panel.json")).map((c) => c.name))
  const engine = openGeocoder(world, towns, registers)
  try {
    const [first] = engine.search("10 Downing Street, London")
    assert.equal(first.number, "10")
    assert.equal(first.street, "Downing Street")
    assert.equal(engine.reverse(first.lon, first.lat)[0].number, "10")
    assert.deepEqual(engine.reverse(NaN, 45), [])
    assert.deepEqual(engine.reverse(0, 92), [])
    assert.deepEqual(engine.search(""), [])
    const point = engine.reverse(2.3522, 48.8566, 30)
    assert(point.some((p) => p.source === "register"))
    assert.throws(() => placeArea(towns, "Springfield, US", 2), /unambiguous/)
    for (const place of ["Oxford, GB", "Tbilisi, GE", "Nairobi, KE", "Lima, PE"]) {
      const location = placeArea(towns, place, 2)
      const { name, cc } = location
      assert(!selected.has(name), "Use cities outside the roster")
      const result = area({ ...location, world, radius: 2 })
      const { bytes, records } = result
      const city = openCity(bytes)
      const data = openWorld(world)
      let probe
      try {
        data.visitArea(location.bounds, (r) => {
          if (!probe && r.street && r.number && r.city && r.node) probe = r
        })
      } finally {
        data.close()
      }
      assert(probe, place)
      const forward = city.search(probe.street, probe.number)
      const reverse = city.reverse(probe.lon, probe.lat)
      assert(
        forward.some((h) => h.numberMatch && distanceKM(h.lon, h.lat, probe.lon, probe.lat) < 0.003),
        place,
      )
      assert(reverse, place)
      assert(distanceKM(reverse.address.lon, reverse.address.lat, probe.lon, probe.lat) < 0.003, place)
      assert.equal(city.reverse(0, 89.999999), null)
      assert.throws(() => city.reverse(10, 95), /Invalid/)
      const [global] = engine.search(probe.street + " " + probe.number + ", " + probe.city)
      assert(global, place)
      const nearest = engine.reverse(probe.lon, probe.lat, 1)
      assert.equal(nearest[0].distance, 0)
      const file = join(root, "reports", cc + ".gca")
      writeFileSync(file, bytes)
      results.push({
        place,
        name,
        cc,
        records,
        bytes: bytes.length,
        file,
        globalErrorKM: distanceKM(global.lon, global.lat, probe.lon, probe.lat),
      })
    }
    const box = { name: "Westminster", cc: "GB", bounds: [-0.144, 51.49, -0.109, 51.522] }
    const local = area({ ...box, world, radius: 2 })
    const engine2 = openCity(local.bytes)
    assert.equal(engine2.search("Downing Street", "10")[0].postcode, "SW1A 2AA")
    assert.equal(engine2.reverse(-0.12771, 51.5035).address.number, "10")
    const compact = area({ ...box, world, radius: 2, compact: true })
    assert.equal(compact.records, local.records)
    assert(compact.bytes.length < local.bytes.length)
    const small = openCity(compact.bytes)
    const firstSmall = small.search("Downing Street", "10")[0]
    assert.equal(firstSmall.postcode, "")
    assert.equal(firstSmall.number, "10")
    assert.equal(small.reverse(-0.12771, 51.5035).address.number, "10")
    writeFileSync(join(root, "reports/westminster-compact.gca"), compact.bytes)
    writeFileSync(join(root, "reports/westminster.gca"), local.bytes)
    assert.equal(local.bytes.compare(area({ ...box, world: join(root, "earth"), radius: 2 }).bytes), 0)
    const joined = area({ ...placeArea(towns, "Wellington, NZ", 1), world, registers, radius: 2 })
    assert(joined.counts.register > 0 && joined.counts.osm > 0)
    const disk = neighborhood({ ...placeArea(towns, "Melbourne, AU", 5), world, registers, radius: 2 })
    return {
      disk,
      regions: results,
      westminster: { records: local.records, bytes: local.bytes.length, compact: compact.bytes.length },
      wellington: { ...joined.counts, records: joined.records, bytes: joined.bytes.length },
    }
  } finally {
    engine.close()
  }
}

function neighborhood(options) {
  const { bytes, disk, inside, records } = area({ ...options, fit: 32000 })
  assert(bytes.length <= 32000)
  assert(disk.reverseMetres > 0 && disk.storedMetres - disk.reverseMetres === 103)
  assert(inside > 0 && inside < records)
  const local = openCity(bytes)
  assert.deepEqual(local.city.disk, disk)
  const points = decode(bytes)
  assert.equal(points.lon.length, records)
  let probes = 0
  for (let i = 0; i < records; i++) {
    const lon = points.lon[i],
      lat = points.lat[i]
    const distance = 1000 * distanceKM(disk.lon, disk.lat, lon, lat)
    if (distance <= disk.reverseMetres) assert(local.reverse(lon, lat))
    else {
      // A point from the protective rim is indexed, but it cannot by itself
      // justify an answer to a query outside the declared service area.
      assert.equal(local.reverse(lon, lat), null)
      probes++
    }
  }
  assert(probes > 0)
  writeFileSync(join(root, "reports/melbourne.gca"), bytes)
  return { ...disk, inside, records, probes, bytes: bytes.length }
}

// This split address comes from the disjoint development pool. No part
// of the test uses the public replay or the later replication windows.
function listSearch() {
  const geo = openGeocoder(join(root, "photon-261220-e7-atlas"), join(root, "towns"))
  try {
    const query = "Inclusa 714,716, Montevideo"
    assert.deepEqual(geo.search(query), [])
    const single = ["714", "716"].map((number) => geo.search("Inclusa " + number + ", Montevideo")[0])
    assert.deepEqual(
      single.map((h) => h.number),
      ["714", "716"],
    )
    for (const q of [query, "Inclusa 714;716, Montevideo", "714,716 Inclusa, Montevideo"])
      assert.deepEqual(searchNumbers(geo, q), single)
    assert.deepEqual(searchNumbers(geo, query, 1), single.slice(0, 1))
    assert.deepEqual(searchNumbers(geo, query, 0), [])
    for (const q of [
      "Inclusa 714;714, Montevideo",
      "Inclusa 714,716,99999999, Montevideo",
      "Inclusa 714,716, Maldonado",
      "10,11 Downing Street, London",
    ])
      assert.deepEqual(searchNumbers(geo, q), [], q)
    assert.deepEqual(searchNumbers(geo, "10 Downing Street, London"), geo.search("10 Downing Street, London"))
  } finally {
    geo.close()
  }
}

if (process.argv.includes("--photon")) listSearch()
columns()
const report = { parity: parity(), sample: sampling(), extracts: countries() }
save(join(root, "reports/serving.json"), report)
console.log(report)
