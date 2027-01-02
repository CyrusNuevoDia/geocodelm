import { zstdDecompressSync } from "node:zlib"
import { buckets, degrees, split, unitBytes } from "./locality-layout.mjs"
import { hash } from "./keys.mjs"
import { tree } from "./place-tree.mjs"

const file = "v8/places/metadata-4edccc8e132c58f7.bin"

// The top level holds city buckets, then square degrees. A negative offset
// points to the first of 25 smaller cells for a densely populated degree.
function offsets(lengths) {
  const out = new Int32Array(lengths.length)
  let child = buckets + degrees, size = 0
  function visit(i) {
    if (lengths[i] === split) {
      out[i] = -child
      for (let j = 0; j < 25; j++) visit(child++)
    } else {
      out[i] = size
      size += lengths[i] * unitBytes
    }
  }
  for (let i = 0; i < buckets + degrees; i++) visit(i)
  return out
}
const starts = offsets(tree)

function locate(lat, lng) {
  const cx = Math.min(1799, Math.floor((lng + 180) * 2000 / 400))
  const cy = Math.min(899, Math.floor((lat + 90) * 2000 / 400))
  const i = buckets + Math.floor(cy / 5) * 360 + Math.floor(cx / 5)
  const cell = (cy % 5) * 5 + cx % 5
  return starts[i] < 0 ? { cx, cy, cell: 0, id: cell - starts[i] } : { cx, cy, cell, id: i }
}

function unpack(block) {
  return zstdDecompressSync(block.subarray(2, 2 + block.readUInt16LE()), { maxOutputLength: 2 << 20 })
}

function decode(raw) {
  const end = raw.indexOf(10)
  const [regions, labels, near, loose, corners, cells, order] = JSON.parse(raw.toString("utf8", 0, end))
  return { regions, labels, near, loose, corners, cells, order, data: raw.subarray(end + 1) }
}

// Match the polynomial and boundary nudge in the offline map exactly.
function cosine(y) {
  const turn = (y / 2000 - 90) * (Math.PI / 180)
  const t = turn * turn
  return 1 - t / 2 + t * t / 24 - t * t * t / 720 + t * t * t * t / 40320
}

// Vertices keep only the low 16 bits. Recover the rest from the previous point.
const unit = (low, around) => around + ((low - around) << 16 >> 16)

// Start with the corner winding counts and walk east, then north to the query.
function inside({ corners, cells, order, data }, { cx, cy, cell }, x, y) {
  const corner = corners[cell]
  if (typeof corner === "number" && cells[cell] === cells[cell + 1]) return corner
  const counts = new Map()
  function add(id, amount) {
    const value = (counts.get(id) ?? 0) + amount
    if (!value) counts.delete(id)
    else if (counts.size < 32 || counts.has(id)) counts.set(id, value)
  }
  if (typeof corner === "number") add(corner, 1)
  else for (let i = 0; i < corner.length; i += 2) add(corner[i], corner[i + 1])
  const px = x + 0.00097, floor = cy * 400 - 0.5
  let p = cells[cell] * 2
  function read() {
    p += 2
    return data.readUInt16LE(p - 2)
  }
  while (p < cells[cell + 1] * 2) {
    const left = read(), right = read(), steps = read()
    let x0 = unit(read(), cx * 400), y0 = unit(read(), cy * 400)
    for (let i = 0; i < steps; i++) {
      const x1 = unit(read(), x0), y1 = unit(read(), y0)
      const up = (x0 <= px) !== (x1 <= px)
      const over = (y0 <= floor) !== (y1 <= floor)
      if (up || over) {
        const dx = x1 - x0, dy = y1 - y0
        const below = dx * (floor - y0) <= dy * (px - x0)
        const north = up && (dx > 0) === below && (dx > 0) === (dy * (px - x0) <= dx * (y - y0))
        const east = over && (dy > 0) === below && x0 + (floor - y0) * dx / dy >= cx * 400
        if (north !== east) {
          const enterLeft = north ? dx > 0 : dy < 0
          add(enterLeft ? left : right, 1)
          add(enterLeft ? right : left, -1)
        }
      }
      x0 = x1
      y0 = y1
    }
  }
  let best = 0, highest = -Infinity
  for (const [id, n] of counts) {
    if (n > highest || n === highest && order[id] < order[best]) {
      highest = n
      best = id
    }
  }
  return best
}

function shore({ cells, data }, { cx, cy, cell }, x, y, scale) {
  const wide = 36 / Math.max(0.05, scale)
  let best = 36 * 36, label = 0, p = 0
  function read() {
    p += 2
    return data.readUInt16LE(p - 2)
  }
  const side = cells.length === 2 ? 1 : 5
  const bx = cx - cell % side, by = cy - Math.floor(cell / side)
  const xmin = Math.max(0, Math.trunc((x - wide) / 400)), xmax = Math.min(1799, Math.trunc((x + wide) / 400))
  const ymin = Math.max(0, Math.trunc((y - 36) / 400)), ymax = Math.min(899, Math.trunc((y + 36) / 400))
  const halo = cells.at(-1) * 2
  let bestCell = Infinity
  function run(col, row) {
    const left = read(), right = read(), steps = read()
    if (left && right || col < xmin || col > xmax || row < ymin || row > ymax) {
      p += (steps + 1) * 4
      return
    }
    let x0 = read(), y0 = read()
    for (let i = 0; i < steps; i++) {
      x0 = unit(x0, col * 400)
      y0 = unit(y0, row * 400)
      const x1 = unit(read(), x0), y1 = unit(read(), y0)
      const dx = (x1 - x0) * scale, dy = y1 - y0, px = (x - x0) * scale, py = y - y0
      const length = dx * dx + dy * dy
      const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0
      const ex = px - t * dx, ey = py - t * dy
      const far = ex * ex + ey * ey
      if (far < best || (label && far === best && row * 1800 + col < bestCell)) {
        best = far
        label = left | right
        bestCell = row * 1800 + col
      }
      x0 = x1
      y0 = y1
    }
  }
  for (let j = 0; j < cells.length - 1; j++) {
    const col = bx + j % side, row = by + Math.floor(j / side)
    if (col < xmin || col > xmax || row < ymin || row > ymax) continue
    p = cells[j] * 2
    while (p < cells[j + 1] * 2) run(col, row)
  }
  p = halo
  while (p < data.length) run(read(), read())
  return label
}

function radiusSquared(steps, coreOnly) {
  let r = 3.5 * 17.99
  for (let i = 33; i < steps; i++) r *= 1.1688
  for (let i = 33; i > steps; i--) r /= 1.1688
  return coreOnly ? Math.max(14.4, Math.min(90, 0.35 * r)) ** 2 : Math.fround(r * r)
}

function circle({ labels, loose }, label, x, y, scale) {
  const area = labels[label]
  function distance(town, coreOnly) {
    const dx = (town[2] - x) * scale, dy = town[3] - y
    const r = radiusSquared(town[4], coreOnly)
    return (dx * dx + dy * dy) / r
  }
  for (const coreOnly of [true, false]) {
    let deepest = 1, best
    for (const id of loose) {
      const town = labels[id]
      if (coreOnly && (!town[5] || town[0] !== area[0])) continue
      const depth = distance(town, coreOnly)
      if (depth < deepest) {
        deepest = depth
        best = town
      }
    }
    if (best && (!area[1] || deepest <= 0.25 || distance(area, true) >= deepest)) return best
    if (area[1]) return area
  }
}

const countryNames = Intl.DisplayNames && new Intl.DisplayNames("en", { type: "region" })
const RAD = Math.PI / 180
const LIMIT = Math.sin(15 / 6371) ** 2

function nearest({ regions, labels, near }, country, x, y, lat) {
  let min = LIMIT, best
  const scale = Math.abs(lat) === 90 ? 0 : Math.cos(lat * RAD)
  for (const id of near) {
    const town = labels[id]
    if (regions[town[0]][2] !== country) continue
    const delta = Math.abs(town[2] - x)
    const dx = Math.min(delta, 720000 - delta)
    const dy = town[3] - y
    const far = Math.sin(dy * RAD / 4000) ** 2 + scale * Math.cos((town[3] / 2000 - 90) * RAD) * Math.sin(dx * RAD / 4000) ** 2
    if (far < min) {
      min = far
      best = town
    }
  }
  return best
}

function location(tile, cell, lat, lng, original = lng) {
  const x = (lng + 180) * 2000, y = (lat + 90) * 2000
  const scale = cosine(y)
  const label = inside(tile, cell, x, y) || shore(tile, cell, x, y, scale)
  if (!label) return null
  const [country, region, group] = tile.regions[tile.labels[label][0]]
  const city = circle(tile, label, x, y, scale)
  const place = city ?? nearest(tile, group, (original + 180) * 2000, y, lat)
  return {
    lat: place ? place[3] / 2000 - 90 : lat,
    lng: place ? place[2] / 2000 - 180 : original,
    name: place?.[1] ?? (region || countryNames?.of(country) || country),
    region, country, match: city ? "inside" : place ? "near" : "region",
  }
}

// The city blocks contain every region observed for that exact dictionary
// spelling. An overlap or a different spelling requires a boundary lookup.
function regionFor(rows, { city, lat, lon }) {
  const row = rows.find(item => item[0] === city)
  if (!row) return
  if (typeof row[1] === "string") return { country: row[1], region: row[2] }
  const x = Math.round(lon * 1e7), y = Math.round(lat * 1e7)
  let match
  for (const [west, south, east, north, country, region] of row[1]) {
    if (x < west || y < south || x > east || y > north) continue
    if (!country || match) return
    match = { country, region }
  }
  return match
}

export function localities(bucket) {
  // Cache bytes only. Parsed polygons and names live for one lookup.
  const cache = new Map()
  let bytes = 0
  async function read(id) {
    let block = cache.get(id)
    if (block) cache.delete(id)
    else {
      const range = { offset: starts[id], length: tree[id] * unitBytes }
      const object = await bucket.get(file, { range })
      block = Buffer.from(await object.arrayBuffer())
      if (cache.has(id)) return unpack(block)
      bytes += block.length
    }
    cache.set(id, block)
    while (bytes > 128 * 1024 || cache.size > 64) {
      const [oldest, data] = cache.entries().next().value
      bytes -= data.length
      cache.delete(oldest)
    }
    return unpack(block)
  }
  async function at(lat, lng, original) {
    const cell = locate(lat, lng)
    if (!tree[cell.id]) return null
    return location(decode(await read(cell.id)), cell, lat, lng, original)
  }
  async function reverse(lat, lng) {
    // The map clips coastlines at the date line. Try the west edge first.
    if (Math.abs(lng) < 180 - 0.0000005) return at(lat, lng, lng)
    return await at(lat, lng > 0 ? -180 : lng, lng) ?? at(lat, 180 - 0.000001, lng)
  }
  async function city(row) {
    return regionFor(JSON.parse(await read(hash(row.city) % buckets)), row)
  }
  async function forward(input, addresses) {
    const hint = input.split(/[,，]/, 2)[1]?.trim()
    const [[row], block] = await Promise.all([addresses, hint && read(hash(hint) % buckets)])
    if (!row?.city || !row.number || !(row.street || row.place)) return
    let area = block && regionFor(JSON.parse(block), row)
    if (!area) area = await reverse(row.lat, row.lon)
    if (!area && hint !== row.city) area = await city(row)
    if (area) return { ...row, country: area.country, region: area.region }
  }
  return { reverse, forward, city }
}
