// Pull a standalone neighborhood from a latitude strip. Each request after
// the first depends on the preceding six-byte range, including on a cold read.
import { closeSync, openSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { crc32, zstdDecompressSync } from "node:zlib"
import { numberKey, plain } from "./names.mjs"
import { bounds, distanceKM, readBytes } from "./world.mjs"
import { preferredNumber } from "./rank.mjs"
import { root } from "./data.mjs"

export const budget = 32000,
  step = 0.25,
  width = 360 / step,
  height = 180 / step
export const entry = 6,
  depth = 10
export const bandFile = (band) => band + ".gcb"

function cell(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90)
    throw Error("Expected longitude and latitude")
  return [
    Math.min(width - 1, Math.floor(x / step) + width / 2),
    Math.min(height - 1, Math.floor(y / step) + height / 2),
  ]
}

export function* ranges(lon, lat) {
  const [column, band] = cell(lon, lat)
  const file = bandFile(band)
  let offset = entry * column
  let u = lon / step - (column - width / 2),
    v = lat / step - (band - height / 2)
  for (let n = 1; n <= depth; n++) {
    const ref = yield { file, offset, length: entry }
    if (ref.length !== entry) throw Error("Truncated directory")
    offset = ref.readUInt32LE()
    const length = ref.readUInt16LE(4)
    if (length) {
      if (length + entry * n > budget) throw Error("Block exceeds cold budget")
      const bytes = yield { file, offset, length }
      if (bytes.length !== length) throw Error("Truncated block")
      return bytes
    }
    if (!offset) return null
    const i = Math.min(3, Math.floor(4 * u)),
      j = Math.min(3, Math.floor(4 * v))
    offset += entry * (i + 4 * j)
    u = 4 * u - i
    v = 4 * v - j
  }
  throw Error("Invalid directory depth")
}

export function readBlock(folder, lon, lat) {
  let fd,
    bytes = 0,
    count = 0
  const reader = ranges(lon, lat)
  try {
    let next = reader.next()
    while (!next.done) {
      const { file, offset, length } = next.value
      fd ??= openSync(join(folder, file), "r")
      count++
      bytes += length
      next = reader.next(readBytes(fd, offset, length))
    }
    return { data: next.value, bytes, count }
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

// Restore seven independent columns. Coordinates are integers in 10^-7 degrees.
export function openBlock(buffer) {
  if (buffer.toString("ascii", 0, 4) !== "GCB1" || crc32(buffer.subarray(8)) !== buffer.readUInt32LE(4))
    throw Error("Corrupt address block")
  const raw = zstdDecompressSync(buffer.subarray(8))
  const start = 4 + raw.readUInt32LE()
  const [box, sources, labels] = JSON.parse(raw.subarray(4, start))
  const n = (raw.length - start) / 28
  if (!Number.isInteger(n) || n < 1) throw Error("Invalid block length")
  const [x, y, s, h, c, p, f] = Array.from({ length: 7 }, (_, col) => {
    const a = new Int32Array(n)
    let last = 0,
      k = start + col * n * 4
    for (let i = 0; i < n; i++, k++) {
      const d = raw[k] | (raw[k + n] << 8) | (raw[k + 2 * n] << 16) | (raw[k + 3 * n] << 24)
      a[i] = last = (last + ((d >>> 1) ^ -(d & 1))) | 0
    }
    return a
  })
  function get(i) {
    const name = labels[s[i] >>> 1],
      code = f[i] >>> 2
    const record = {
      lon: x[i] / 1e7,
      lat: y[i] / 1e7,
      number: h[i] < 0 ? labels[~h[i]] : String(h[i]),
      street: s[i] & 1 ? "" : name,
      place: s[i] & 1 ? name : "",
      city: labels[c[i]],
      postcode: labels[p[i]],
      node: !!(f[i] & 1),
    }
    if (code) Object.assign(record, { cc: sources[code - 1][0], source: "register" })
    return record
  }
  const [west, south, size] = box,
    east = west + size,
    north = south + size
  function covers(lon, lat) {
    return (
      lon >= west &&
      lat >= south &&
      (lon < east || (lon === 180 && east === 180)) &&
      (lat < north || (lat === 90 && north === 90))
    )
  }
  function reverse(lon, lat, osmOnly = false) {
    if (!covers(lon, lat)) throw Error("Outside this block")
    const { dx, dy, from, to, ranges } = bounds(lon, lat, 100)
    // Country files are tried in catalog order within the first degree cell
    // they touch. This matters when two countries give the same coordinate.
    const order = new Set([0])
    if (!osmOnly)
      for (let line = from; line <= to; line++)
        for (const [left, right] of ranges)
          for (let k = Math.floor(180 + left); k <= Math.floor(180 + right); k++) {
            for (let j = 0; j < sources.length; j++) if (sources[j][1].includes(361 * line + k)) order.add(j + 1)
          }
    const candidates = Array.from({ length: sources.length + 1 }, () => [])
    for (let i = 0; i < n; i++) {
      const code = f[i] >>> 2
      if (!order.has(code)) continue
      if (Math.abs(y[i] / 1e7 - lat) > dy) continue
      const delta = Math.abs(x[i] / 1e7 - lon)
      if (Math.min(delta, 360 - delta) > dx) continue
      const d2 = (1000 * distanceKM(x[i] / 1e7, y[i] / 1e7, lon, lat)) ** 2
      if (d2 <= 10000) candidates[code].push({ i, d2, node: f[i] & 1 })
    }
    const hits = []
    for (const code of order) {
      const rows = candidates[code].sort((a, b) => a.d2 - b.d2 || b.node - a.node)
      const best = []
      for (let j = 0; j < rows.length && best.length < 5;) {
        let end = j + 1
        while (end < rows.length && rows[j].d2 === rows[end].d2 && rows[j].node === rows[end].node) end++
        const tied = rows.slice(j, end).map(({ i, d2 }) => {
          const hit = get(i)
          if (code) hit.match = "nearest"
          hit.distance = Math.sqrt(d2)
          return hit
        })
        for (const hit of [tied.length === 1 ? tied[0] : preferredNumber(tied), ...tied]) {
          if (
            best.some(
              (b) =>
                b.lon === hit.lon &&
                b.lat === hit.lat &&
                b.number === hit.number &&
                b.street === hit.street &&
                b.city === hit.city &&
                b.place === hit.place &&
                b.postcode === hit.postcode,
            )
          )
            continue
          best.push(hit)
          if (best.length === 5) break
        }
        j = end
      }
      hits.push(...best)
    }
    return hits.sort((a, b) => a.distance - b.distance).slice(0, 5)
  }
  function search(street, number, osmOnly = false) {
    const key = plain(street),
      wanted = numberKey("", String(number))
    if (!key || !wanted) return []
    const hits = []
    for (let i = 0; i < n; i++) {
      if (osmOnly && f[i] >>> 2) continue
      if (numberKey("", h[i] < 0 ? labels[~h[i]] : String(h[i])) !== wanted || plain(labels[s[i] >>> 1]) !== key)
        continue
      if (covers(x[i] / 1e7, y[i] / 1e7)) hits.push(get(i))
    }
    return hits
  }
  return { box, count: n, get, covers, reverse, search }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      at: { type: "string" },
      file: { type: "string" },
      out: { type: "string" },
      folder: { type: "string", default: join(root, "blocks") },
      osm: { type: "boolean" },
    },
  })
  const xy = values.at?.split(",")
  const pair = xy?.map(Number)
  if (
    (xy && (xy.length !== 2 || xy.some((s) => !s.trim()))) ||
    (!xy && (!values.file || positionals.length !== 2)) ||
    (xy && positionals.length) ||
    (values.file && values.out)
  )
    throw Error("Use --at=lon,lat [--out file], or --file file with --at=lon,lat or street and number")
  if (pair) cell(...pair)
  const result = values.file ? { data: readFileSync(values.file) } : readBlock(values.folder, ...pair)
  const { data, ...stats } = result
  const area = data && openBlock(data)
  if (values.out) {
    if (!data) throw Error("No block covers these coordinates. Nothing written.")
    writeFileSync(values.out, data)
  }
  console.log(
    JSON.stringify(
      {
        ...stats,
        box: area?.box,
        records: area?.count,
        hits: !area ? [] : pair ? area.reverse(...pair, values.osm) : area.search(...positionals, values.osm),
      },
      null,
      2,
    ),
  )
}
