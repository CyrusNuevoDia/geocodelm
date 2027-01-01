// Transpose the two frozen indexes into independently decodable regions.
// This path sees all spatial pages. It needs no city list or requests.
import assert from "node:assert/strict"
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs"
import { join } from "node:path"
import { zstdCompressSync, zstdDecompressSync, crc32, constants } from "node:zlib"
import { root } from "./data.mjs"
import { bounds, readBytes } from "./world.mjs"
import { unpack } from "./columns.mjs"
import { fileHash, hash, json, save, serviceIdentity } from "./identity.mjs"
import { budget, depth, height, width, step, entry, bandFile, openBlock } from "./blocks.mjs"

const scale = 1e7
const bandStart = (band) => band * step - 90

// Keep label pages hot for sequential export. The normal lookup reader
// intentionally uses a much smaller cache.
function layer(dir) {
  const {
    page,
    encoding,
    counts,
    step: spacing,
    width: stride,
    cc,
    cells,
    quantum,
  } = json(join(dir, "world.json"))
  assert.equal(encoding, "rice")
  const files = []
  function table(name) {
    const idx = readFileSync(join(dir, name + ".idx"))
    const fd = openSync(join(dir, name + ".bin"), "r")
    files.push(fd)
    const offset = (i) => Number(idx.readBigUInt64LE(i * 16 + 8))
    return {
      read: (i) => readBytes(fd, offset(i), offset(i + 1) - offset(i)),
      start: (i) => Number(idx.readBigUInt64LE(i * 16)),
    }
  }
  function labels(name) {
    const file = table(name),
      pages = []
    return (i) => {
      const k = Math.floor(i / page)
      pages[k] ??= JSON.parse(zstdDecompressSync(file.read(k)))
      return pages[k][i % page]
    }
  }
  const points = table("points"),
    number = labels("number"),
    city = labels("city"),
    street = labels("street"),
    postcode = labels("postcode")
  function scan(south, north, add) {
    const low = Math.floor(((90 + south) * scale) / spacing) * stride
    const high = (1 + Math.floor(((90 + north) * scale) / spacing)) * stride
    const end = Math.ceil(counts.points / page)
    let start = 0,
      stop = end
    while (start < stop) {
      const mid = (start + stop) >>> 1
      if (points.start(mid) < low) start = mid + 1
      else stop = mid
    }
    for (let k = Math.max(0, start - 1); k < end && points.start(k) < high; k++) {
      const [xs, ys, s, h, c, p, flags] = unpack(points.read(k), spacing / quantum)
      const n = Math.min(page, counts.points - k * page)
      for (let i = 0; i < n; i++) {
        const extra = (flags[i] >>> 2) - 1,
          middle = cc ? 0 : quantum >> 1
        const y = Math.min(90 * scale, ys[i] * quantum + (extra < 0 ? middle : Math.floor(extra / quantum)))
        const lat = y / scale
        if (lat < south || lat > north) continue
        const x = Math.min(180 * scale, xs[i] * quantum + (extra < 0 ? middle : extra % quantum))
        add({
          x,
          y,
          lon: x / scale,
          lat,
          cc: cc ?? "",
          s: street(s[i]),
          h: number(h[i]),
          c: city(c[i]),
          p: postcode(p[i]),
          f: flags[i] & 3,
        })
      }
    }
  }
  return { scan, cc, cells: new Set(cells), n: counts.points, close: () => files.forEach((fd) => closeSync(fd)) }
}

function openLayers(dir) {
  const countries = Object.keys(json(join(dir, "national/catalog.json")))
  return [layer(join(dir, "atlas")), ...countries.map((cc) => layer(join(dir, "national", cc)))]
}

function margin(south, size) {
  const poleward = Math.max(Math.abs(south), Math.abs(south + size))
  return bounds(0, poleward, 100.001)
}

function roots(layers, band) {
  const south = bandStart(band),
    north = south + step,
    { dx, dy } = margin(south, step)
  const bins = Array.from({ length: width }, () => [])
  const counts = {}
  for (const layer of layers) {
    let owned = 0
    layer.scan(south - dy, north + dy, (row) => {
      if (row.lat >= south && (row.lat < north || north === 90)) owned++
      const from = Math.floor((row.lon - dx) / step) + width / 2
      const last = Math.min(from + width - 1, Math.floor((row.lon + dx) / step) + width / 2)
      for (let i = from; i <= last; i++) bins[(i + width) % width].push(row)
    })
    counts[layer.cc || "osm"] = owned
  }
  return { bins, counts }
}

function children([west, south, size], rows, fn) {
  const half = size / 2
  for (let j = 0; j <= 1; j++) {
    const y = south + half * j
    const { dx, dy } = margin(y, half)
    for (let i = 0; i <= 1; i++) {
      const x = west + half * i
      const selected = rows.filter((r) => {
        if (r.lat < y - dy || r.lat > y + half + dy) return false
        const delta = Math.abs(r.lon - (x + half / 2))
        return Math.min(delta, 360 - delta) <= half / 2 + dx
      })
      fn([x, y, half], selected, i, j)
    }
  }
}

// Preserve the original source order for co-located numbers and preserve
// the countries visited on either side of a degree boundary.
function countryCells([west, south, size], layers, used) {
  const cells = new Set()
  const { dx, dy } = margin(south, size)
  for (
    let j = Math.max(0, Math.floor(south + 90 - dy));
    j <= Math.min(180, Math.floor(south + size + 90 + dy));
    j++
  ) {
    for (let i = Math.floor(west + 180 - dx); i <= Math.floor(west + size + 180 + dx); i++) {
      cells.add(j * 361 + ((i + 360) % 360))
      if (i === 0 || i === 360) cells.add(j * 361 + 360)
    }
  }
  return layers.filter((l) => l.cc && used.has(l.cc)).map((l) => [l.cc, [...cells].filter((i) => l.cells.has(i))])
}

const compression = { params: { [constants.ZSTD_c_compressionLevel]: 5 } }
function pack(box, rows, layers) {
  const used = new Set()
  for (const r of rows) if (r.cc) used.add(r.cc)
  const sources = countryCells(box, layers, used)
  const codes = new Map(sources.map(([cc], i) => [cc, 4 * (i + 1)]))
  codes.set("", 0)
  const labels = new Map()
  function label(text) {
    let id = labels.get(text)
    if (id === undefined) labels.set(text, (id = labels.size))
    return id
  }
  const n = rows.length,
    data = Buffer.allocUnsafe(28 * n),
    prev = new Int32Array(7)
  function put(i, j, v) {
    const diff = v - prev[j]
    prev[j] = v
    const k = 4 * j * n + i,
      d = (diff << 1) ^ (diff >> 31)
    data[k] = d
    data[k + n] = d >>> 8
    data[k + 2 * n] = d >>> 16
    data[k + 3 * n] = d >>> 24
  }
  for (let i = 0; i < n; i++) {
    const r = rows[i]
    put(i, 0, r.x)
    put(i, 1, r.y)
    put(i, 2, label(r.s) * 2 + (r.f >> 1))
    put(i, 3, /^(?:0|[1-9]\d{0,8})$/.test(r.h) ? Number(r.h) : ~label(r.h))
    put(i, 4, label(r.c))
    put(i, 5, label(r.p))
    put(i, 6, codes.get(r.cc) + r.f)
  }
  const header = Buffer.from(JSON.stringify([box, sources, [...labels.keys()]]))
  const size = Buffer.alloc(4)
  size.writeUInt32LE(header.length)
  const output = zstdCompressSync(Buffer.concat([size, header, data]), compression)
  const prefix = Buffer.alloc(8)
  prefix.write("GCB1")
  prefix.writeUInt32LE(crc32(output), 4)
  return Buffer.concat([prefix, output])
}

function check(bytes, rows) {
  const tile = openBlock(bytes)
  if (tile.count !== rows.length) throw Error("Row count changed")
  let inside = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i],
      hit = tile.get(i)
    if (
      hit.lon !== row.lon ||
      hit.lat !== row.lat ||
      hit.number !== row.h ||
      hit.street !== (row.f & 2 ? "" : row.s) ||
      hit.place !== (row.f & 2 ? row.s : "") ||
      hit.city !== row.c ||
      hit.postcode !== row.p ||
      hit.node !== !!(row.f & 1) ||
      (hit.cc ?? "") !== row.cc
    )
      throw Error("Decoded record changed")
    if (tile.covers(row.lon, row.lat)) inside++
  }
  return inside
}

export function buildBand(layers, band, path) {
  const { bins, counts } = roots(layers, band)
  const fd = openSync(path, "w")
  let length = 0
  function write(bytes, offset) {
    const start = offset ?? length
    let n = 0
    while (n < bytes.length) n += writeSync(fd, bytes, n, bytes.length - n, start + n)
    if (offset === undefined) length += n
    return start
  }
  const stats = { band, counts, leaves: 0, records: 0, owned: 0, dir: 0, maxRequests: 1, maxCold: entry }
  function reserve(count) {
    const buffer = Buffer.alloc(count * entry)
    stats.dir += buffer.length
    const start = write(buffer)
    return {
      set(slot, offset, size) {
        buffer.writeUInt32LE(offset, entry * slot)
        buffer.writeUInt16LE(size, entry * slot + 4)
      },
      start,
      finish: () => write(buffer, start),
    }
  }
  function fit(box, rows, d, set) {
    if (!rows.length) return true
    if (rows.length > 9000 && box[2] > 0.001) return false
    const bytes = pack(box, rows, layers)
    const cold = d * entry + bytes.length
    // Reserve space in the same transfer budget for a cold street lookup.
    if (cold > budget - 1024) return false
    stats.leaves++
    stats.records += rows.length
    stats.owned += check(bytes, rows)
    stats.maxRequests = Math.max(stats.maxRequests, d + 1)
    stats.maxCold = Math.max(stats.maxCold, cold)
    set(write(bytes), bytes.length)
    return true
  }
  // One six-byte entry covers two quadtree levels. If the first split is
  // small enough, let four slots share one body without a second read.
  function split(box, rows, d, dir, slot) {
    if (fit(box, rows, d, (offset, size) => dir.set(slot, offset, size))) return
    if (d >= depth) throw Error("Too dense " + JSON.stringify({ box, n: rows.length }))
    const next = reserve(16)
    dir.set(slot, next.start, 0)
    children(box, rows, (b, r, x, y) => {
      const k = 2 * x + 8 * y
      if (
        fit(b, r, d + 1, (offset, size) => {
          for (const s of [k, k + 1, k + 4, k + 5]) next.set(s, offset, size)
        })
      )
        return
      children(b, r, (bb, rr, i, j) => split(bb, rr, d + 1, next, k + i + 4 * j))
    })
    next.finish()
  }
  try {
    const top = reserve(width)
    for (let i = 0; i < bins.length; i++) {
      split([step * i - 180, bandStart(band), step], bins[i], 1, top, i)
      bins[i] = undefined
    }
    top.finish()
    assert.equal(
      stats.owned,
      Object.values(counts).reduce((a, b) => a + b, 0),
    )
    return { ...stats, bytes: length }
  } finally {
    closeSync(fd)
  }
}

export function blockIdentity(dir) {
  const files = ["blocks", "block-build", "columns", "world", "rank", "names"].map((f) =>
    fileHash(new URL(f + ".mjs", import.meta.url)),
  )
  const inputs = serviceIdentity(join(dir, "atlas"), join(dir, "towns"), join(dir, "national"))
  return { inputs, signature: hash(JSON.stringify({ files, inputs })) }
}

if (import.meta.main) {
  const [folder = join(root, "blocks"), arg = "all", part = "0", threads = "1"] = process.argv.slice(2)
  const worker = Number(part),
    jobs = Number(threads)
  if (!Number.isSafeInteger(worker) || !Number.isSafeInteger(jobs) || worker < 0 || worker >= jobs)
    throw Error("Supply a zero-based worker index below the number of workers")
  const bands = arg === "all" ? Array.from({ length: height }, (_, i) => i) : arg.split(",").map(Number)
  if (arg.split(",").some((s) => !s.trim()) || bands.some((b) => !Number.isInteger(b) || b < 0 || b >= height))
    throw Error("Supply all or a list of latitude strip numbers from 0 through 719")
  mkdirSync(folder, { recursive: true })
  const layers = openLayers(root)
  try {
    const { signature } = blockIdentity(root)
    for (const [i, band] of bands.entries()) {
      if (i % jobs !== worker) continue
      const path = join(folder, bandFile(band))
      if (existsSync(path + ".json")) {
        const report = json(path + ".json")
        assert.equal(report.signature, signature)
        assert.equal(fileHash(path), report.sha256)
        continue
      }
      const start = performance.now()
      const stats = buildBand(layers, band, path + ".tmp")
      renameSync(path + ".tmp", path)
      const report = { ...stats, signature, sha256: fileHash(path) }
      save(path + ".json.tmp", report)
      renameSync(path + ".json.tmp", path + ".json")
      console.log(
        band,
        report.owned,
        report.leaves,
        report.bytes,
        report.maxCold,
        Math.round(performance.now() - start),
        "ms",
      )
    }
  } finally {
    layers.forEach((layer) => layer.close())
  }
}
