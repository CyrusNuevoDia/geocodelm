// node evals/reverse/reverse-edge.ts [dist-dir] [--held | --misses]
import { hash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { isDeepStrictEqual } from "node:util"
import type { connectReverse, Nearby } from "../../packages/reverse/src/reverse.ts"
import { distanceKm } from "../places.ts"
import { wilson } from "../stats.ts"

const args = process.argv.slice(2)
const held = args.includes("--held"), misses = args.includes("--misses")
const [dir = "dist", extra] = args.filter(a => !a.startsWith("-"))
if (extra !== undefined || (held && misses) || args.some(a => a.startsWith("-") && !["--held", "--misses"].includes(a))) {
  console.error("usage: node evals/reverse/reverse-edge.ts [dist-dir] [--held | --misses]")
  process.exit(2)
}
const data = new URL("../../datasets/", import.meta.url)
const lines = (name: string) => readFileSync(new URL(name, data), "utf8").trimEnd().split("\n")
const digest = (id: number) => hash("sha256", String(id), "buffer")
const zones = new Map<string, string>()
function canonical(zone: string) {
  if (!zones.has(zone)) {
    try {
      zones.set(zone, new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone)
    } catch {
      zones.set(zone, zone)
    }
  }
  return zones.get(zone)!
}

type Point = { lat: number; lng: number }
type City = Point & { id: number; country: string; timezone: string; order: number }
type Probe = Point & { city: City; offshore?: boolean }
const rad = Math.PI / 180
const wrap = (lng: number) => (lng + 540) % 360 - 180
const km = (a: Point, b: Point) => distanceKm(a.lat, a.lng, b.lat, b.lng)
const multi = new Set("US CA RU AU BR MX ID KZ CD ES PT EC CL AR CN MN PG GL KI FM AQ".split(" "))

// A 60 km arc fits within one cell on each Cartesian axis, including at the seam and poles.
const grid = new Map<number, City[]>()
function cell(p: Point) {
  const r = 6371 / 60, xy = r * Math.cos(p.lat * rad)
  return Math.floor(xy * Math.cos(p.lng * rad)) * 65536 +
    Math.floor(xy * Math.sin(p.lng * rad)) * 256 + Math.floor(r * Math.sin(p.lat * rad))
}
function border(p: City) {
  if (!multi.has(p.country)) return false
  const key = cell(p)
  for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
    const bucket = grid.get(key + 65536 * x + 256 * y + z)
    if (bucket?.some(q => q.timezone !== p.timezone && km(p, q) <= 60)) return true
  }
  return false
}

// Some GeoNames IDs share a point. Assign that point once before splitting.
const owners = new Map<string, City>()
for (const line of lines("geonames/cities500.txt")) {
  const c = line.split("\t")
  if (!c[8] || !c[17]) continue
  const id = +c[0], key = digest(id)
  const city = { id, lat: +c[4], lng: +c[5], country: c[8], timezone: canonical(c[17]), order: key.readUInt32BE(1) }
  const index = cell(city)
  if (!grid.has(index)) grid.set(index, [])
  grid.get(index)!.push(city)
  const point = city.lat + "," + city.lng
  const owner = owners.get(point)
  if (!owner || id < owner.id) owners.set(point, city)
}
const pool = [...owners.values()].filter(p => Boolean(digest(p.id)[0] & 1) === held)
pool.sort((a, b) => a.order - b.order || a.id - b.id)
const used = new Set<number>()
function sample(n: number, test: (p: City) => boolean) {
  const rows: Probe[] = []
  for (const city of pool) {
    if (used.has(city.id) || !test(city)) continue
    rows.push({ city, lat: city.lat, lng: city.lng })
    used.add(city.id)
    if (rows.length === n) break
  }
  return rows
}

// Independent frozen polygon index from evals/reverse.sha256. Coordinates are
// integer 1/2000 degrees, rings are closed, and each area owns consecutive rings.
function landMask() {
  function array(name: string, dtype: string) {
    const bytes = readFileSync(new URL("reverse/index/region_" + name + ".npy", data))
    if (bytes[6] !== 1 || !bytes.toString("ascii", 10, 128).includes("'" + dtype + "'")) throw Error("Unexpected region index")
    return bytes.subarray(10 + bytes.readUInt16LE(8))
  }
  function offsets(name: string) {
    const bytes = array(name, "<i8")
    return Array.from(new BigInt64Array(bytes.buffer, bytes.byteOffset, bytes.length / 8), Number)
  }
  const rings = offsets("rings"), areas = offsets("areas")
  const bytes = array("xy", "<i4")
  const xy = new Int32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  const area = new Uint16Array(xy.length / 2)
  // Keep edges in area order within latitude bands so overlapping polygons
  // form a union, while holes toggle parity only within their own area.
  const bands: number[][] = Array.from({ length: 18001 }, () => [])
  const band = (y: number) => Math.floor(y / 20) + 9000
  for (let a = 0; a < areas.length - 1; a++) {
    for (let r = areas[a]; r < areas[a + 1]; r++) {
      for (let i = rings[r]; i < rings[r + 1] - 1; i++) {
        const y = xy[2 * i + 1], end = xy[2 * i + 3]
        if (y === end) continue
        area[i] = a
        for (let b = band(Math.min(y, end)); b <= band(Math.max(y, end)); b++) bands[b].push(i)
      }
    }
  }
  return (p: Point) => {
    const x = p.lng * 2000, y = p.lat * 2000
    let current = -1, inside = false
    for (const i of bands[band(y)]) {
      const j = i * 2, y1 = xy[j + 1], y2 = xy[j + 3]
      if ((y1 > y) === (y2 > y)) continue
      if (xy[j] + (xy[j + 2] - xy[j]) * (y - y1) / (y2 - y1) <= x) continue
      if (inside && area[i] !== current) return true
      current = area[i]
      inside = !inside
    }
    return inside
  }
}

function coastal() {
  const land = landMask()
  const fixtures = new Map<number, string[]>()
  for (const line of lines("reverse/" + (held ? "held" : "dev") + ".jsonl")) {
    const row = JSON.parse(line)
    if (row.town) fixtures.set(row.town.place, row.country)
  }
  const linked = (p: City) => fixtures.get(p.id)?.includes(p.country)
  const rows: Probe[] = []
  let fromFixtures = 0
  for (const city of [...pool.filter(linked), ...pool.filter(p => !linked(p))]) {
    if (used.has(city.id) || !land(city)) continue
    for (let j = 0; j < 8; j++) {
      const angle = ((city.order + j) % 8) * Math.PI / 4
      const at = (d: number) => ({
        lat: city.lat + d * Math.cos(angle) / 111.195,
        lng: wrap(city.lng + d * Math.sin(angle) / (111.195 * Math.cos(city.lat * rad))),
      })
      // Uncovered region geometry is a sea proxy. Require open water beyond
      // the first crossing to screen out narrow gaps and small inland lakes.
      if (land(at(1.2)) || land(at(3)) || land(at(6))) continue
      let d = 0.151 + 0.648 * (city.order / 2 ** 32)
      if (rows.length % 2 === 0) {
        if (land(at(0.49))) continue
        let lo = 0, hi = 0.49
        for (let k = 0; k < 10; k++) {
          const mid = (lo + hi) / 2
          if (land(at(mid))) lo = mid
          else hi = mid
        }
        d = hi + 0.3
        if (land(at(d))) continue
      }
      const point = at(d)
      rows.push({ ...point, city, offshore: !land(point) })
      used.add(city.id)
      if (linked(city)) fromFixtures++
      break
    }
    if (rows.length === 1000) break
  }
  console.log("Coastal targets linked to split fixtures:", fromFixtures)
  return rows
}

const borders = sample(1000, border)
const seam = sample(150, p => Math.abs(p.lng) >= 175)
const polar = [...seam, ...sample(500 - seam.length, p => Math.abs(p.lat) >= 62)]
const coast = coastal()
const all = [...borders, ...coast, ...polar]
if (borders.length !== 1000 || coast.length !== 1000 || polar.length !== 500 || used.size !== 2500 ||
    all.some(p => Boolean(digest(p.city.id)[0] & 1) !== held)) throw Error("Invalid counts or split")
console.log(held ? "held" : "tuning", "• 2,500 distinct GeoNames IDs, 0 outside split • seam:", seam.length)
const { reverseGeocode, reverseGeocodeBatch }: ReturnType<typeof connectReverse> =
  await import(pathToFileURL(resolve(dir, "index.js")).href)
const rate = (k: number, n: number) => n ? (100 * k / n).toFixed(1) + "% [" + wilson(k, n) + "]" : "-"
const table: Record<string, object> = {}
async function score(group: string, rows: Probe[]) {
  const n = rows.length
  let country = 0, timezone = 0, nonNull = 0, distance = 0, joint = 0
  let offshore = 0, seaHits = 0, at300 = 0, missing = 0, inconsistent = 0
  for (const [i, p] of rows.entries()) {
    const hit = await reverseGeocode(p.lat, p.lng)
    const cc = hit?.country === p.city.country
    const tz = !!hit?.timezone && canonical(hit.timezone) === p.city.timezone
    const d = hit?.distanceKm
    const sane = !!hit && d != null && d >= 0 && Math.abs(km(p, hit) - d) <= 0.02
    if (d == null) missing++
    else if (!sane) inconsistent++
    const close = sane && d <= 15
    country += +cc
    timezone += +tz
    nonNull += +(hit != null)
    distance += +(group === "coastal-jitter" ? close : sane)
    const right = cc && tz && (group === "tz-borders" || (group === "coastal-jitter" ? close : sane))
    joint += +right
    if (p.offshore) {
      offshore++
      seaHits += +(hit != null)
      if (i % 2 === 0) at300 += +(hit != null)
    }
    if (!right && misses) console.log(group, p.lat, p.lng, "wanted", p.city.country, p.city.timezone, "got", hit?.country, hit?.timezone, d)
  }
  console.log(group, "distance unavailable:", missing, "inconsistent:", inconsistent)
  if (offshore) console.log("Offshore non-null:", seaHits, "/", offshore, "• ~300 m beyond crossing:", at300, "/ 500")
  table[group] = { n, country: rate(country, n), timezone: rate(timezone, n), "non-null": rate(nonNull, n),
    distance: rate(distance, n), joint: rate(joint, n) }
  return joint / n
}

// Chukotka to Alaska via the Diomede Islands. Use unwrapped longitudes
// until interpolation is complete. Offset the second route by ~560 metres.
const path = [[66.1, 179.4], [66.2, 183], [66.05, 190.33], [65.76, 190.94], [65.758, 191.05], [65.61, 191.91], [65.57, 192.4]]
const track = Array.from({ length: 500 }, (_, i) => {
  const t = i / 499 * (path.length - 1), j = Math.min(Math.floor(t), path.length - 2)
  const lerp = (k: number) => path[j][k] + (path[j + 1][k] - path[j][k]) * (t - j)
  return { lat: lerp(0) + (held ? 0.005 : 0), lng: wrap(lerp(1)) }
})
const columns = { lats: Float64Array.from(track, p => p.lat), lngs: Float64Array.from(track, p => p.lng) }
const interleaved = Float64Array.from(track.flatMap(p => [p.lat, p.lng]))
const scalar: (Nearby | null)[] = []
for (const p of track) scalar.push(await reverseGeocode(p.lat, p.lng))
const batches = {
  objects: () => reverseGeocodeBatch(track),
  columns: () => reverseGeocodeBatch(columns),
  interleaved: () => reverseGeocodeBatch(interleaved),
}
const parity = new Array<boolean>(track.length).fill(true)
for (const [name, run] of Object.entries(batches)) {
  const results = await run()
  if (results.length !== track.length) throw Error("Batch length mismatch")
  let exact = 0
  for (const [i, value] of scalar.entries()) {
    if (isDeepStrictEqual(value, results[i])) exact++
    else parity[i] = false
  }
  const times = []
  for (let i = 0; i < 11; i++) {
    const start = performance.now()
    await run()
    times.push(performance.now() - start)
  }
  console.log(name, exact + "/500 exact,", Math.round(500000 / times.sort((a, b) => a - b)[5]), "pts/s")
}
const correct = parity.filter(Boolean).length
const scores = [await score("tz-borders", borders), await score("coastal-jitter", coast),
  await score("antimeridian-polar", polar), correct / track.length]
table["gpx-batch-parity"] = { n: track.length, "non-null": rate(scalar.filter(Boolean).length, track.length), joint: rate(correct, track.length) }
console.log("Wilson 95% intervals. Distance requires agreement within 20 m and, on the coast, ≤15 km.")
console.table(table)
console.log("Reverse Edge Score (mean joint success incl. parity, excluding distance for tz-borders):",
  (25 * scores.reduce((a, b) => a + b)).toFixed(3) + "%")
if (correct !== track.length) throw Error("Scalar/batch mismatch")
