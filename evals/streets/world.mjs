import { unpack as unpackPoints, unpackRefs, routeStarts, streetOf } from "./columns.mjs"
import { preferredNumber } from "./rank.mjs"
// All records are stored once in spatial order. The text index refers to
// their positions, so lookup and reverse always return the same labels.
import { openSync, closeSync, readFileSync, readSync } from "node:fs"
import { join } from "node:path"
import { zstdDecompressSync } from "node:zlib"
import { plain } from "./names.mjs"

const scale = 10_000_000
const houseKey = (text) => {
  const value = plain(text)
  return /^[0-9]{1,9}$/.test(value) ? value.padStart(10, "0") : value
}

const degree = Math.PI / 180,
  earth = 6371000
export function distanceKM(x, y, lon, lat) {
  const a =
    Math.sin(((lat - y) * degree) / 2) ** 2 +
    Math.cos(y * degree) * Math.cos(lat * degree) * Math.sin(((lon - x) * degree) / 2) ** 2
  return ((2 * earth) / 1000) * Math.asin(Math.sqrt(Math.min(1, a)))
}
export function bounds(lon, lat, radius, cellsPerDegree = 1) {
  const c = Math.cos(lat * degree)
  const dy = radius / earth / degree
  // A radius touching either pole can include any longitude.
  const dx = Math.abs(lat) + dy >= 90 ? 180 : Math.asin(Math.sin(radius / earth) / c) / degree
  const from = Math.floor((90 + Math.max(-90, lat - dy)) * cellsPerDegree)
  const to = Math.floor((90 + Math.min(90, lat + dy)) * cellsPerDegree)
  const ranges =
    dx === 180
      ? [[-180, 180]]
      : lon - dx <= -180
        ? [
            [-180, lon + dx],
            [lon - dx + 360, 180],
          ]
        : lon + dx >= 180
          ? [
              [lon - dx, 180],
              [-180, lon + dx - 360],
            ]
          : [[lon - dx, lon + dx]]
  return { c, dx, dy, from, to, ranges }
}

function lower(n, predicate) {
  let a = 0,
    b = n
  while (a < b) {
    const mid = Math.floor((a + b) / 2)
    if (predicate(mid)) a = mid + 1
    else b = mid
  }
  return a
}

export function unpack(bytes, size, columns) {
  if (bytes.length !== columns * size * 4) throw Error("Bad page size")
  const result = []
  for (let j = 0; j < columns; j++) {
    const values = new Int32Array(size)
    const base = j * size * 4
    let previous = 0
    for (let i = 0; i < size; i++) {
      const a = base + i
      const delta = bytes[a] | (bytes[a + size] << 8) | (bytes[a + size * 2] << 16) | (bytes[a + size * 3] << 24)
      values[i] = previous = (previous + ((delta >>> 1) ^ -(delta & 1))) | 0
    }
    result.push(values)
  }
  return result
}

export function unpackPostings(raw, page) {
  const value = unpack(raw, page, 3)
  const [, street, local] = value
  let start = 0
  for (let i = 1; i < page; i++) {
    if (street[i] !== street[i - 1]) start += local[i - 1]
    local[i] -= start
  }
  return value
}

export function readBytes(fd, offset, length) {
  const buffer = Buffer.allocUnsafe(length)
  let n = 0
  while (n < length) {
    const read = readSync(fd, buffer, n, length - n, offset + n)
    if (!read) throw Error("Incomplete index")
    n += read
  }
  return buffer
}

function pages(dir, file, { page, counts, quantum, cc, step, encoding }, columns, capacity) {
  const index = readFileSync(join(dir, file + ".idx"))
  const fd = openSync(join(dir, file + ".bin"), "r")
  const offsets = [],
    first = []
  for (let i = 0; i < index.length; i += 16) {
    first.push(Number(index.readBigUInt64LE(i)))
    offsets.push(Number(index.readBigUInt64LE(i + 8)))
  }
  const count = counts[file]
  const length = Math.ceil(count / page)
  if (length + 1 !== first.length) throw Error("Invalid directory for " + file)
  // The country router can hold several databases at a time.
  if (cc) capacity = file === "points" ? 8 : file === "postings" ? 12 : file === "routes" ? 16 : 6
  const starts =
    encoding === "rice" && file === "postings"
      ? routeStarts(zstdDecompressSync(readBytes(fd, 0, offsets[0])))
      : null
  if (starts && starts.length !== counts.street + 1) throw Error("Invalid route count")
  function decode(buffer) {
    if (starts) return unpackRefs(buffer, starts)
    if (encoding === "rice" && file === "points") return unpackPoints(buffer, step / quantum)
    const raw = zstdDecompressSync(buffer)
    if (file === "postings") return unpackPostings(raw, page)
    if (file === "routes") return unpack(raw, raw.length / 4, 1)[0]
    return columns ? unpack(raw, page, columns) : JSON.parse(raw)
  }
  const cache = new Map()
  function get(id) {
    if (id < 0 || id >= length) throw RangeError(file + " page " + id)
    const existing = cache.get(id)
    if (existing) return existing
    const offset = offsets[id]
    const value = decode(readBytes(fd, offset, offsets[id + 1] - offset))
    if (file === "points" && quantum > 1) {
      // Official records already lie on the microdegree grid. For OSM use
      // midpoints, except where multiple points would share the same bin.
      const [x, y, , , , , flags] = value
      const centre = cc ? 0 : quantum >> 1
      for (let i = 0; i < x.length; i++) {
        const residual = (flags[i] >>> 2) - 1
        x[i] = Math.min(180 * scale, x[i] * quantum + (residual < 0 ? centre : residual % quantum))
        y[i] = Math.min(90 * scale, y[i] * quantum + (residual < 0 ? centre : Math.floor(residual / quantum)))
        flags[i] &= 3
      }
    }
    if (cache.size >= capacity) cache.delete(cache.keys().next().value)
    cache.set(id, value)
    return value
  }
  // The first and last key on either side of a page break can be equal.
  function begin(key) {
    return Math.max(0, lower(length, (i) => first[i] < key) - 1)
  }
  function end(key) {
    return lower(length, (i) => first[i] <= key)
  }
  return { get, begin, end, count, length, starts, close: () => closeSync(fd) }
}

function dictionary(dir, name, meta, fold) {
  const { page } = meta
  const file = pages(dir, name, meta, 0, 64)
  const value = (id) => file.get(Math.floor(id / page))[id % page]
  const first = fold ? JSON.parse(readFileSync(join(dir, name + ".json"))).map((v) => Buffer.from(v)) : []
  function boundary(key) {
    const n = lower(first.length, (i) => first[i].compare(key) < 0)
    if (!n) return 0
    const block = file.get(n - 1)
    return (n - 1) * page + lower(block.length, (i) => Buffer.from(fold(block[i])).compare(key) < 0)
  }
  function range(text, prefix = false) {
    const key = Buffer.from(fold(text))
    if (!key.length) return [0, 0]
    const lo = boundary(key)
    const hi = boundary(Buffer.concat([key, Buffer.from([prefix ? 255 : 0])]))
    return [lo, hi]
  }
  return { value, range, close: file.close }
}

export function openWorld(dir) {
  const meta = JSON.parse(readFileSync(join(dir, "world.json")))
  if (meta.version !== 3) throw Error("Unknown world format")
  const { step, width, page, counts } = meta
  const streets = dictionary(dir, "street", meta, plain)
  const numbers = dictionary(dir, "number", meta, houseKey)
  const towns = dictionary(dir, "city", meta)
  const postal = dictionary(dir, "postcode", meta)
  const coords = pages(dir, "points", meta, 7, 128)
  const refs = pages(dir, "postings", meta, 3, 64)
  const routes = pages(dir, "routes", meta, 1, 1024)
  const cityIds = new Map()
  for (let i = 1; i < counts.city; i++) {
    const key = plain(towns.value(i))
    if (!key) continue
    const prev = cityIds.get(key)
    if (!prev) cityIds.set(key, i)
    else if (Array.isArray(prev)) prev.push(i)
    else cityIds.set(key, [prev, i])
  }
  function get(id) {
    if (!(id >= 0 && id < counts.points)) throw RangeError("Bad location")
    const [x, y, s, h, c, p, flags] = coords.get(Math.floor(id / page))
    const i = id % page
    const place = !!(flags[i] & 2)
    return {
      lon: x[i] / scale,
      lat: y[i] / scale,
      number: numbers.value(h[i]),
      street: place ? "" : streets.value(s[i]),
      place: place ? streets.value(s[i]) : "",
      city: towns.value(c[i]),
      postcode: postal.value(p[i]),
      node: !!(flags[i] & 1),
    }
  }

  function posting(key) {
    if (!refs.count) return 0
    const block = refs.begin(key)
    const [h, s] = refs.get(block)
    const start = block * page
    const length = Math.min(page, refs.count - start)
    if (!refs.starts) return start + lower(length, (i) => h[i] * counts.street + s[i] < key)
    const number = Math.floor(key / counts.street),
      cut = refs.starts[key % counts.street]
    return start + lower(length, (i) => h[i] < number || (h[i] === number && s[i] < cut))
  }

  function addresses(street, number, prefix = false, limit = Infinity, city = "", localOnly = false, nearby) {
    const [from, to] = numbers.range(number)
    if (from === to) return []
    const [lo, hi] = streets.range(street, prefix)
    if (lo === hi) return []
    const ranges = []
    for (let i = from; i < to; i++) {
      const key = i * counts.street
      const left = posting(key + lo),
        right = posting(key + hi)
      if (left < right) ranges.push({ left, right, number: i })
    }
    if (!ranges.length) return []
    function collect(wanted, pages) {
      const results = []
      const hash = 1 + (wanted % 255)
      for (const { left, right, number } of ranges) {
        const n = Math.min(limit, right - left)
        let lastBlock = -1,
          lastName = -1
        for (let j = 0; j < n; j++) {
          const k = left + Math.floor(((right - left) * j) / n)
          const [, s, index] = refs.get(Math.floor(k / page))
          const at = k % page
          const street = refs.starts ? (hi === lo + 1 ? lo : streetOf(refs.starts, s[at])) : s[at]
          const local = refs.starts ? s[at] - refs.starts[street] : index[at]
          const table = routes.get(Math.floor(street / page))
          const route = table[table[street % page] + local]
          const id = route >>> 8,
            hint = route & 255
          if (wanted && hint && hint !== hash) continue
          if (id === lastBlock && street === lastName) continue
          lastBlock = id
          lastName = street
          if (pages && !pages.has(id)) continue
          const [, , labels, nums, cities] = coords.get(id)
          const offset = id * page
          for (let r = 0; r < Math.min(page, counts.points - offset); r++) {
            if (labels[r] === street && nums[r] === number && (!wanted || cities[r] === wanted))
              results.push(get(offset + r))
          }
        }
      }
      return results
    }
    const wanted = city && cityIds.get(plain(city))
    if (wanted) {
      const exact = Array.isArray(wanted) && wanted.find((id) => towns.value(id) === city)
      const hits = exact
        ? collect(exact)
        : Array.isArray(wanted)
          ? wanted.flatMap((i) => collect(i))
          : collect(wanted)
      if (hits.length || localOnly) return hits
    }
    if (localOnly) return []
    // A common street can span thousands of pages. If no literal city
    // matched, apply the caller's geographic fallback before reading them.
    // Postal-code and compound requests still need the complete label scan.
    if (nearby && city && !/[,0-9]/.test(city) && ranges.some((r) => r.right - r.left > 20)) {
      if (Array.isArray(wanted)) {
        const hits = wanted.flatMap((i) => collect(i))
        if (hits.length) return hits
      }
      const pages = new Set()
      for (const centre of nearby()) {
        const window = bounds(centre.lon, centre.lat, 1000 * centre.km, scale / step)
        inWindow(window, pages)
      }
      return pages.size ? collect(0, pages) : []
    }
    return collect(0)
  }

  function inWindow({ from, to, ranges }, blocks) {
    for (let line = from; line <= to; line++) {
      for (const [a, b] of ranges) {
        const start = coords.begin(width * line + Math.floor(((a + 180) * scale) / step))
        const end = coords.end(width * line + Math.floor(((b + 180) * scale) / step))
        for (let id = start; id < end; id++) blocks.add(id)
      }
    }
  }

  // Use the same sparse directory for custom downloads as for reverse
  // lookup. A bounding box includes both of its edges.
  function visitArea([west, south, east, north], visit) {
    const blocks = new Set()
    const row = (y) => Math.floor(((90 + y) * scale) / step)
    inWindow({ from: row(south), to: row(north), ranges: [[west, east]] }, blocks)
    for (const block of blocks) {
      const [x, y] = coords.get(block)
      const n = Math.min(page, counts.points - block * page)
      for (let i = 0; i < n; i++) {
        if (x[i] / scale >= west && x[i] / scale <= east && y[i] / scale >= south && y[i] / scale <= north) {
          visit(get(block * page + i))
        }
      }
    }
  }

  function reverse(lon, lat, limit = 5, radius = 100) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return []
    const { dx, dy, from, to, ranges } = bounds(lon, lat, radius, scale / step)
    const blocks = new Set()
    inWindow({ from, to, ranges }, blocks)
    const best = []
    let worst = radius * radius
    for (const block of blocks) {
      const [x, y, , , , , flags] = coords.get(block)
      const count = Math.min(page, coords.count - block * page)
      for (let i = 0; i < count; i++) {
        const pointLat = y[i] / scale
        if (Math.abs(lat - pointLat) > dy) continue
        const delta = Math.abs(x[i] / scale - lon)
        if (Math.min(delta, 360 - delta) > dx) continue
        const d2 = (1000 * distanceKM(x[i] / scale, pointLat, lon, lat)) ** 2
        if (d2 > worst) continue
        best.push({ d2, node: flags[i] & 1, id: block * page + i })
      }
    }
    best.sort((a, b) => a.d2 - b.d2 || b.node - a.node)
    const result = []
    for (let i = 0; i < best.length && result.length < limit;) {
      let end = i + 1
      while (end < best.length && best[end].d2 === best[i].d2 && best[end].node === best[i].node) end++
      const tied = best.slice(i, end).map(({ id, d2 }) => ({ ...get(id), distance: Math.sqrt(d2) }))
      const winner = tied.length === 1 ? tied[0] : preferredNumber(tied)
      for (const hit of [winner, ...tied]) {
        if (
          result.some(
            (a) =>
              a.lon === hit.lon &&
              a.lat === hit.lat &&
              a.number === hit.number &&
              a.street === hit.street &&
              a.city === hit.city &&
              a.place === hit.place &&
              a.postcode === hit.postcode,
          )
        )
          continue
        result.push(hit)
        if (result.length === limit) break
      }
      i = end
    }
    return result
  }
  function close() {
    for (const file of [coords, refs, routes, streets, numbers, towns, postal]) file.close()
  }
  return { meta, addresses, reverse, get, visitArea, close, hasCity: (city) => cityIds.has(plain(city)) }
}

// Read only the city directory to route requests to optional country files.
export function localities(dir) {
  const meta = JSON.parse(readFileSync(join(dir, "world.json")))
  const dictionary = pages(dir, "city", meta, 0, 1)
  const names = []
  try {
    for (let i = 0; i < dictionary.length; i++) names.push(...dictionary.get(i))
  } finally {
    dictionary.close()
  }
  return { names, cells: meta.cells }
}
