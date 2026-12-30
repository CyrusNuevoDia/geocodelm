import { openSights } from "./sights.js"
import fs from "node:fs"
import { openPack } from "../../../countries/engine/index.ts"
import { makePrint } from "./sight-key.js"

const path = "../../../landmarks/dist/"
const read = (name) => fs.readFileSync(path + name)
const words = read("words.bin")
const print = makePrint(JSON.parse(words))

function reader(bytes) {
  let i = 0
  return () => {
    let v = 0,
      b,
      s = 0
    do {
      b = bytes[i++]
      v |= (b & 127) << s
      s += 7
    } while (b >= 128)
    return v
  }
}
const all = []
for (const dir of ["", "apart/"]) {
  for (const file of fs.readdirSync(path + dir).sort()) {
    if (!/^[A-Z]{2}\.bin$/.test(file)) continue
    const data = read(dir + file),
      count = data.readUInt32LE()
    let pos = 36
    const [text, y, x, views, kinds, counts, prints, halves] = Array.from({ length: 8 }, (_, i) =>
      data.subarray(pos, (pos += data.readUInt32LE(4 + 4 * i))),
    )
    if (pos !== data.length) throw Error(file)
    const names = text.toString().split("\n"),
      lat = reader(y),
      lng = reader(x)
    for (let i = 0, j = 0; i < count; i++) {
      const a = lat(),
        b = lng()
      if (views[i] >= 94 || (kinds[i] === 3 && views[i] >= 80)) {
        const aliases = []
        for (let t = j; t < j + counts[i]; t++)
          aliases.push(prints.readUIntLE(3 * t, 3) | (((halves[t >> 1] >> (4 * (t & 1))) & 15) << 24))
        all.push({ country: file.slice(0, 2), name: names[i], v: views[i], kind: kinds[i], a, b, aliases })
      }
      j += counts[i]
    }
  }
}
all.sort((a, b) => b.v - a.v)
const index = new Map(),
  points = [],
  countries = []
// Prioritize the most visited sights, then their highest-share aliases.
// Save space on lesser-known towns already covered at city precision.
const budget = 985000
const existing = new Map(),
  airports = new Map()
for (const line of fs.readFileSync("../../../../datasets/geonames/cities500.txt", "utf8").trimEnd().split("\n")) {
  const [, name, ascii, aliases, lat, lng, , , country] = line.split("\t")
  const place = { lat: +lat, lng: +lng, country }
  for (const q of [name, ascii, ...aliases.split(",")]) {
    if (/^[A-Z]{3}$/.test(q)) {
      const key = print(q)
      if (!airports.has(key)) airports.set(key, [])
      airports.get(key).push(place)
    }
    if (!q || q.length <= 3) continue
    const k = print(q)
    if (!existing.has(k)) existing.set(k, place)
  }
}
function duplicateCity(s, k) {
  const p = existing.get(k)
  return (
    p &&
    s.country === p.country &&
    Math.abs(s.a / 500 - 90 - p.lat) < 0.08 &&
    Math.abs(s.b / 500 - 180 - p.lng) < 0.08
  )
}
const codes = new Set()
for (let a = 65; a <= 90; a++)
  for (let b = 65; b <= 90; b++) for (let c = 65; c <= 90; c++) codes.add(print(String.fromCharCode(a, b, c)))
const bands = Array.from({ length: 256 }, () => [])
for (const s of all) {
  s.primary = print(s.name)
  const redundant = s.kind === 1 && s.v < 120 && duplicateCity(s, s.primary)
  if (s.name && !redundant && !index.has(s.primary)) index.set(s.primary, s)
  const boost = [0, 5, 4, 4, 4][s.kind]
  for (let j = 0; j < s.aliases.length; j++) {
    const k = s.aliases[j]
    if (s.kind === 1 && duplicateCity(s, k)) continue
    const priority =
      s.kind === 3 && codes.has(k) ? 255 : Math.max(0, s.v + boost - Math.round(11 * Math.log2(1 + j / 2)))
    bands[priority].push([k, s])
  }
}
fill: for (const band of bands.reverse()) {
  for (const [k, s] of band) {
    const prev = index.get(k)
    if (prev) {
      // An uppercase airport code can also be a common word or a
      // city alias. A nearby GeoNames code corroborates the airport.
      if (
        prev.kind !== 3 &&
        s.kind === 3 &&
        airports
          .get(k)
          ?.some(
            (p) =>
              p.country === s.country &&
              Math.abs(s.a / 500 - 90 - p.lat) < 1 &&
              Math.abs(s.b / 500 - 180 - p.lng) < 1,
          )
      )
        index.set(k, s)
      else if (s.v >= prev.v + 24 && (prev.kind !== 3 || !codes.has(k))) index.set(k, s)
    } else index.set(k, s)
    if (index.size >= budget) break fill
  }
}
// The country packs also contain villages below the cities500 threshold.
// Use only names missing from both general indexes, with low prior weight.
const cells = new Map()
const empty = print("")
for (const cc of ["RS", "EE", "NZ", "SI", "HR", "LU", "NO"]) {
  const bytes = fs.readFileSync("../../../countries/dist/" + cc + ".bin")
  const pack = openPack(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
  for (const prefix of "abcdefghijklmnopqrstuvwxyz") {
    for (const { name, lat, lng } of pack.suggest(prefix, Infinity, { kinds: ["town"] })) {
      const k = print(name)
      if (k === empty || name.length < 4 || existing.has(k) || index.has(k)) continue
      // Village names share a 0.1° cell within a country. The maximum
      // displacement is about 8 km, keeping the point ID within 18 bits.
      const y = Math.round(lat * 10),
        x = Math.round(lng * 10)
      const cell = cc + ":" + y + ":" + x
      let town = cells.get(cell)
      if (!town) {
        town = { country: cc, name, primary: k, v: 72, kind: 5, a: (y + 900) * 50, b: (x + 1800) * 50 }
        cells.set(cell, town)
        all.push(town)
      }
      index.set(k, town)
    }
  }
}
const retained = new Set(index.values())
for (const s of all) {
  if (!retained.has(s)) continue
  let cc = countries.indexOf(s.country)
  if (cc < 0) cc = countries.push(s.country) - 1
  if (cc >= 256) throw Error("country")
  s.id = points.length
  points.push([Math.round(s.a / 4), Math.round(s.b / 4), cc, s.v, s.kind])
}
if (points.length > 262144) throw Error("Too many sights: " + points.length)
// Order by popularity band, country, then a Morton curve to give gzip
// short coordinate deltas. Remap the sight IDs before packing the prints.
function spread(x) {
  x = (x | (x << 8)) & 0x00ff00ff
  x = (x | (x << 4)) & 0x0f0f0f0f
  x = (x | (x << 2)) & 0x33333333
  return (x | (x << 1)) & 0x55555555
}
const order = points.map(([a, b, cc, v, kind], id) => ({
  id,
  key: (((v >> 3) * 256 + cc) * 6 + kind) * 2 ** 32 + 2 * spread(a) + (spread(b) >>> 0),
}))
order.sort((a, b) => a.key - b.key)
const remap = new Uint32Array(points.length)
const coords = Buffer.alloc(points.length * 7)
// Zigzag encode the signed 16-bit difference modulo 65536.
// Most high bytes are zero, so keep them in a separate stream.
function delta(i, d) {
  const z = (d << 1) ^ ((d << 16) >> 31)
  coords[i] = z
  coords[2 * points.length + i] = z >>> 8
}
let y = 0,
  x = 0
for (const [j, { id }] of order.entries()) {
  const [a, b, cc, v, kind] = points[id]
  remap[id] = j
  delta(j, a - y)
  delta(points.length + j, b - x)
  y = a
  x = b
  coords[4 * points.length + j] = cc
  coords[5 * points.length + j] = v & 248
  coords[6 * points.length + j] = kind
}
// Elias-Fano. The upper bits of the sorted prints are unary gaps.
// The eight low bits and the 18-bit geographic identifier share a row.
const n = index.size,
  high = Buffer.alloc(Math.ceil((n + 2 ** 20) / 8)),
  low = Buffer.alloc(Math.ceil((n * 26) / 8) + 4)
let i = 0
for (const k of Uint32Array.from(index.keys()).sort()) {
  const b = (k >>> 8) + i
  high[b >> 3] |= 1 << (b & 7)
  const v = (remap[index.get(k).id] << 8) | (k & 255),
    p = 26 * i++,
    j = p >> 3,
    s = p & 7
  low.writeUInt32LE(((v << s) | low[j]) >>> 0, j)
}
const header = Buffer.from(JSON.stringify([countries, points.length, n, words.length]) + "\n")
const binary = Buffer.concat([header, words, coords, high, low])
// Check the public decoder including longitude wrap at the date line.
const lookup = openSights(binary)
for (const s of retained) {
  if (!s.name || index.get(s.primary) !== s) continue
  const hit = lookup(s.name)
  const [y, x] = points[s.id]
  if (hit?.country !== s.country || hit.lat !== y / 125 - 90 || hit.lng !== x / 125 - 180)
    throw Error("Failed sight round trip: " + s.name)
}
fs.writeFileSync("sights.bin", binary)
console.log({ n, points: points.length, countries: countries.length })
