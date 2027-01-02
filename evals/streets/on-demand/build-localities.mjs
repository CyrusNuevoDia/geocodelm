import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync, zstdCompressSync } from "node:zlib"
import {
  count, loose, townOf, kinds, header, text, regionName, countryOf, countryCode,
  facts, begin, outside, counts, links, X, Y, segments, reach2,
} from "../../../models/reverse/build/geometry.mjs"
import { hash } from "./keys.mjs"
import { buckets, degrees, split, unitBytes } from "./locality-layout.mjs"

const output = "datasets/v8/build"
const chunks = [], sizes = [], children = []
function append(bytes, subdivide = false) {
  const compressed = zstdCompressSync(bytes)
  const units = Math.ceil((compressed.length + 2) / unitBytes)
  if (subdivide && units > 80) return split
  if (units >= split) throw Error("Locality block is too large: " + compressed.length)
  const block = Buffer.alloc(units * unitBytes)
  block.writeUInt16LE(compressed.length)
  compressed.copy(block, 2)
  chunks.push(block)
  return units
}

const regions = Array.from({ length: header[4] }, (_, i) => [
  text(countryCode[countryOf[i]]), text(regionName[i]), countryOf[i],
])

// With a literal city we can read the region in parallel with the address.
// If multiple boxes contain the answer, the reader checks the exact boundary.
function addCities() {
  const groups = Array.from({ length: buckets }, () => [])
  const bounds = JSON.parse(readFileSync(output + "/bounds.json"))
  for (const [city, boxes] of bounds) {
    if (!city || !boxes.length) continue
    const group = groups[hash(city) % buckets]
    if (boxes.length === 1 && boxes[0][0] >= 0) {
      const [country, region] = regions[boxes[0][0]]
      group.push([city, country, region])
    } else {
      group.push([city, boxes.map(([id, box]) => [...box, ...(regions[id]?.slice(0, 2) ?? [])])])
    }
  }
  for (const group of groups) sizes.push(append(Buffer.from(JSON.stringify(group))))
}
addCities()

// The reverse map uses 2,000 units per degree, with 5 x 5 cells per degree.
// A town may be a polygon, a population-scaled circle, or a nearby fallback.
const towns = Array.from({ length: degrees }, () => [])
const centres = Array.from({ length: degrees }, () => [])
const cities = Array.from({ length: count }, (_, i) => {
  const region = kinds[2 * i]
  if (townOf[i] < 0) return [region]
  const x = facts[i * 4 + 2], y = facts[i * 4 + 3]
  const col = Math.floor(x / 2000), row = Math.max(0, Math.min(179, Math.floor(y / 2000)))
  towns[row * 360 + (col + 360) % 360].push(i)
  if (i >= loose) centres[row * 360 + Math.min(359, col)].push(i)
  return [region, text(facts[i * 4]), x, y, facts[i * 4 + 1], kinds[2 * i + 1] >> 8 === 9 ? 1 : 0]
})
// The model prepends each circle to its cell's linked list. Keep that tie order.
for (const row of centres) row.reverse()
const owner = new Uint32Array(header[1])
for (let i = 0; i < header[2]; i++) owner.fill(i, links[i * 5], links[i * 5 + 5])

function pack(baseX, baseY, side) {
  const sx = Math.floor(baseX / 5), sy = Math.floor(baseY / 5)
  const ids = new Map([[0, 0]])
  function id(label) {
    if (!ids.has(label)) ids.set(label, ids.size)
    return ids.get(label)
  }

  const segmentsIn = [], cells = [], shore = [], corners = []
  let coast = false
  function runs(cx, cy, halo) {
    const cell = cy * 1800 + cx
    const dest = halo ? shore : segmentsIn
    for (let j = begin[cell]; j < begin[cell + 1]; j++) {
      const start = segments[j] >>> 8, n = (segments[j] & 255) + 1
      const chain = 5 * owner[start]
      const left = links[chain + 1], right = links[chain + 2]
      if (!left || !right) coast = true
      if (halo && left && right) continue
      if (halo) dest.push(cx, cy)
      dest.push(id(left), id(right), n)
      for (let p = start; p <= start + n; p++) dest.push(X[p], Y[p])
    }
  }
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const cell = (baseY + y) * 1800 + baseX + x
    const ref = outside[cell]
    if (ref === 1 || ref >>> 31) coast = true
    if (ref >>> 31) {
      // Several polygons overlap the cell's southwest corner.
      const p = ref & 0x7fffffff
      const pairs = []
      for (let j = 0; j < counts[p]; j++) pairs.push(id(counts[p + 1 + 2 * j]), counts[p + 2 + 2 * j])
      corners.push(pairs)
    } else corners.push(id(ref - 1))
    cells.push(segmentsIn.length)
    runs(baseX + x, baseY + y, false)
  }
  cells.push(segmentsIn.length)
  // The model snaps to shore within 36 units. At high latitudes that can
  // reach two cells east or west. Include only coastal segments in the halo.
  if (coast) {
    for (let y = Math.max(0, baseY - 1); y <= Math.min(899, baseY + side); y++) {
      for (let x = Math.max(0, baseX - 2); x <= Math.min(1799, baseX + side + 1); x++) {
        if (x >= baseX && x < baseX + side && y >= baseY && y < baseY + side) continue
        runs(x, y, true)
      }
    }
  }
  if (ids.size === 1) return 0

  const half = side * 200
  function horizontal(x, wrap = true) {
    const dx = Math.abs(x - (baseX * 400 + half))
    return Math.max(0, (wrap ? Math.min(dx, 720000 - dx) : dx) - half)
  }
  const vertical = y => Math.max(0, Math.abs(y - (baseY * 400 + half)) - half)
  const lat = Math.max(Math.abs(sy - 90), Math.abs(sy - 89))
  const scale = Math.cos(lat * Math.PI / 180)
  const width = lat === 90 ? 180 : Math.asin(Math.sin(30 / 6371) / scale) * 180 / Math.PI
  const dist = Math.ceil(width)
  const nearbyCountries = new Set()
  for (const k of ids.keys()) if (k && townOf[k] < 0) nearbyCountries.add(countryOf[kinds[2 * k]])
  const nearest = [], circles = []
  for (let row = Math.max(0, sy - 1); row <= Math.min(179, sy + 1); row++) {
    for (let col = sx - dist; col <= Math.min(sx + dist, sx - dist + 359); col++) {
      for (const k of towns[row * 360 + (col + 360) % 360]) {
        if (!nearbyCountries.has(countryOf[kinds[2 * k]])) continue
        const [, , x, y] = cities[k]
        if (vertical(y) <= 540 && horizontal(x) <= width * 2000 + 1) nearest.push(k)
      }
    }
    for (let col = Math.max(0, sx - 1); col <= Math.min(359, sx + 1); col++) {
      for (const k of centres[row * 360 + col]) {
        const [, , x, y] = cities[k]
        if (vertical(y) ** 2 + (horizontal(x, false) * scale) ** 2 <= Math.max(14.4 ** 2, reach2[k - loose]) + 1) {
          circles.push(id(k))
        }
      }
    }
  }
  const nearby = nearest.sort((a, b) => a - b).map(id)
  const local = new Map()
  const labels = Array.from(ids.keys(), k => {
    if (!k) return null
    const [region, ...rest] = cities[k]
    if (!local.has(region)) local.set(region, local.size)
    return [local.get(region), ...rest]
  })
  if (ids.size > 65535) throw Error("Too many labels for a 16-bit cell")
  const lands = Array.from(local.keys(), r => regions[r] ?? ["", "", -1])
  const order = []
  Array.from(ids.keys()).sort((a, b) => a - b).forEach((k, i) => { order[ids.get(k)] = i })
  const data = Buffer.from(JSON.stringify([lands, labels, nearby, circles, corners, cells, order]) + "\n")
  const binary = Buffer.from(Uint16Array.from(segmentsIn.concat(shore)).buffer)
  return append(Buffer.concat([data, binary]), side === 5)
}

for (let y = 0; y < 900; y += 5) for (let x = 0; x < 1800; x += 5) {
  const size = pack(x, y, 5)
  sizes.push(size)
  if (size !== split) continue
  for (let dy = 0; dy < 5; dy++) for (let dx = 0; dx < 5; dx++) children.push(pack(x + dx, y + dy, 1))
}

function save(name, ext, bytes) {
  const sha256 = createHash("sha256").update(bytes).digest("hex")
  const file = name + "-" + sha256.slice(0, 16) + "." + ext
  writeFileSync(output + "/" + file, bytes)
  return { path: "/v8/places/" + file, bytes: bytes.length, sha256 }
}
const directory = save("directory", "br", brotliCompressSync(Buffer.from(sizes.concat(children))))
const data = save("metadata", "bin", Buffer.concat(chunks))
writeFileSync(output + "/files.json", JSON.stringify({ directory, data }, null, 2) + "\n")
console.log({ directory, data })
