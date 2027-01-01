import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { buildBand } from "./block-build.mjs"
import { bandFile, openBlock, readBlock, budget, step, ranges } from "./blocks.mjs"
import { lookupAddress, routeAddress, streetId } from "./by-name.mjs"
import { fileHash, json, save } from "./identity.mjs"

const folder = mkdtempSync(join(tmpdir(), "geocodelm-test-"))
function point(lon, lat, h, extra = {}) {
  const x = Math.round(lon * 1e7),
    y = Math.round(lat * 1e7)
  return { x, y, lon: x / 1e7, lat: y / 1e7, h, s: "Main Street", p: "", c: "", f: 1, ...extra }
}
function layer(cc, rows, cells = []) {
  return {
    cc,
    cells: new Set(cells),
    scan(lo, hi, add) {
      for (const row of rows) if (row.lat >= lo && row.lat <= hi) add({ ...row, cc })
    },
  }
}
function build(layers, lat) {
  const band = Math.min(180 / step - 1, Math.floor(lat / step) + 90 / step)
  return buildBand(layers, band, join(folder, bandFile(band)))
}
function load(x, y) {
  const { data, bytes } = readBlock(folder, x, y)
  assert(bytes <= budget)
  const tile = openBlock(data)
  assert(tile.covers(x, y))
  return tile
}

function names() {
  // An alternating street forces a change list long enough to exercise binary
  // search. A gap cannot be filled in merely because both neighbors exist.
  const road = Array.from({ length: 98 }, (_, i) => point(0.1 + (i % 2) * step, 0.1, String(i), { c: "Tór" }))
  road.splice(44, 1)
  const rows = [
    ...road,
    point(0.1, 0.1, "006-A", { s: "南門", c: "臺南", f: 3 }),
    point(0.1, 0.1, "8 bis", { s: "Rue Neuve", c: "Val, Nord" }),
    point(0.1, 0.1, "9"),
    point(0.1, 0.1, "4", { s: "", c: "Tór" }),
  ]
  const stats = build([layer("", rows)], 0.1)
  const path = join(folder, bandFile(stats.band))
  save(path + ".json", { ...stats, sha256: fileHash(path) })
  const dir = join(folder, "datasets/geonames")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "cities500.txt"), "1\tTór\tTor\t\t0.1\t0.1\n")
  const parts = join(folder, "parts")
  execFileSync(
    process.execPath,
    [join(import.meta.dirname, "index-names.mjs"), folder, parts, String(stats.band)],
    {
      cwd: folder,
    },
  )
  execFileSync(resolve("datasets/streets/.venv/bin/python"), [
    "-B",
    join(import.meta.dirname, "index_names.py"),
    parts,
    folder,
  ])
  const report = json(join(folder, "names.json"))
  assert.equal(report.counts.missingStreet, 1)
  assert.equal(report.counts.missingCity, 1)
  assert.equal(report.keys, road.length + 2)
  assert.equal(report.streets, 3)
  assert(report.changes > 16)
  for (const row of road) {
    const answer = lookupAddress(folder, [row.s, row.h, row.c])
    assert.equal(answer.hits[0].lon, row.lon)
    assert.equal(answer.hits[0].number, row.h)
    assert(answer.data.length < answer.bytes && answer.bytes <= budget)
    assert.deepEqual(answer.data, readBlock(folder, row.lon, row.lat).data)
  }
  for (const [query, number] of [
    ["004 Main St, Tor", "4"],
    ["MAIN STREET 95， Tór", "95"],
    ["南門 6-a, 臺南", "006-A"],
    ["8 bis Rue Neuve, Val, Nord", "8 bis"],
  ])
    assert.equal(lookupAddress(folder, query).hits[0]?.number, number, query)
  for (const query of ["44 Main Street, Tór", "42 Main Street, Wrong", "42 Fake Street, Tor", "Main Street"])
    assert.deepEqual(lookupAddress(folder, query).hits, [])

  const route = routeAddress("3 Main Street, Tor")
  const first = route.next()
  const range = Buffer.alloc(8)
  range.writeUInt32LE(budget / 8, 4)
  const { done, value } = route.next(range)
  assert(done)
  assert.equal(value.reason, "budget")
  assert.equal(value.bytes, first.value.length)
  assert.equal(value.count, 1)

  // Exactly the remaining bytes are allowed. One extra byte must be
  // declined before issuing the body read.
  for (const extra of [0, 1]) {
    const iter = routeAddress(["Main Street", "3", "Tor"])
    const chunk = Buffer.alloc(8)
    chunk.writeUInt32LE(1, 4)
    const widths = [iter.next().value.length, iter.next(chunk).value.length]
    chunk.writeUInt32LE(streetId("tor", "mainstreet")[1])
    chunk.writeUInt32LE(0x80000000, 4)
    widths.push(iter.next(chunk).value.length)
    const billed = widths.reduce((n, width) => n + width, 0)
    chunk.fill(0)
    chunk.writeUInt16LE(budget - billed + extra, 2)
    const body = iter.next(chunk)
    if (extra) {
      assert(body.done && body.value.reason === "budget")
      assert.equal(body.value.bytes, billed)
    } else {
      assert(!body.done)
      assert.equal(body.value.length + billed, budget)
    }
  }
}

try {
  for (const p of [
    [NaN, 0],
    [1, 91],
    [-181, 0],
    [0, -Infinity],
  ])
    assert.throws(() => readBlock(folder, ...p))
  const trip = ranges(0, 0)
  trip.next()
  const invalid = Buffer.alloc(6)
  invalid.writeUInt16LE(budget, 4)
  assert.throws(() => trip.next(invalid), /budget/)
  const osm = layer("", [
    point(0, 0, "2"),
    point(0, 0, "4"),
    point(0, 0, "4"),
    point(0, 0, "6", { f: 0 }),
    point(0, 0.0002, "1–2", { s: "Riverbank", f: 3 }),
    point(-0.0002, -0.0002, "3A"),
    point(0, 0.0008993, "12"),
    point(0, 0.0008994, "14"),
    point(179.99998, 0, "86"),
    point(-179.99998, 0, "84"),
  ])
  const east = layer("GB", [point(0, 0, "GB")], [90 * 361 + 180])
  const west = layer("IE", [point(0, 0, "IE")], [89 * 361 + 179])
  build([osm, east, west], 0)
  build([osm, east, west], -0.1)
  const area = load(0, 0)
  assert.deepEqual(
    area.reverse(0, 0).map((x) => x.number),
    ["4", "2", "6", "IE", "GB"],
  )
  assert.deepEqual(
    area.reverse(0, 0, true).map((x) => x.number),
    ["4", "2", "6", "1–2", "3A"],
  )
  assert.equal(area.search("Main Street", "3A").length, 0)
  assert.equal(area.search("Main Street", "GB").length, 1)
  assert.equal(area.search("Main Street", "GB", true).length, 0)
  assert.equal(area.search("Riverbank", "1-2")[0].place, "Riverbank")
  assert.equal(area.search("Riverbank", "12").length, 0)
  assert.equal(load(-0.0002, -0.0002).search("MAIN STREET", "3a").length, 1)
  assert.equal(load(180, 0).reverse(180, 0).length, 2)
  assert.equal(load(-180, 0).reverse(-180, 0).length, 2)
  assert.throws(() => area.reverse(-0.1, 0), /Outside/)
  const broken = readBlock(folder, 0, 0).data
  broken[broken.length - 1] ^= 1
  assert.throws(() => openBlock(broken), /Corrupt/)
  assert.deepEqual(readBlock(folder, 15, 0), { data: null, count: 1, bytes: 6 })
  const empty = build([layer("", [])], 42)
  assert.equal(empty.maxCold, 6)
  assert.equal(empty.maxRequests, 1)
  build([layer("", [point(0, 0.0008993, "12"), point(0, 0.0008994, "14")])], 0)
  assert.deepEqual(
    load(0, 0)
      .reverse(0, 0)
      .map((x) => x.number),
    ["12"],
  )
  for (const pole of [90, -90]) {
    build([layer("", [point(81, pole * 0.999999, "17")])], pole)
    assert.equal(load(-174, pole).reverse(-174, pole)[0].number, "17")
  }
  // Exercise every directory transition on a dense area straddling both axes.
  const many = Array.from({ length: 30000 }, (_, i) =>
    point(15 + (i % 200) / 800, 30 + Math.floor(i / 200) / 600, String(i)),
  )
  const stats = build([layer("", many)], 30)
  assert(stats.leaves > 1)
  for (let i = 0; i < many.length; i += 137) {
    const r = many[i],
      tile = load(r.lon, r.lat)
    assert.equal(tile.search(r.s, r.h)[0].number, r.h)
    assert.equal(tile.reverse(r.lon, r.lat)[0].number, r.h)
  }
  names()
  console.log(
    "Verified cold transfers, address routing, duplicates, boundaries, poles, 100 m cutoff and dense splits",
  )
} finally {
  rmSync(folder, { recursive: true })
}
