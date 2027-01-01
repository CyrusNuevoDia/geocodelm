// A page stores independently decodable unsigned integers. Each stream
// adapts the number of low bits from recent magnitudes. Small quotients
// are unary and larger ones use an exponential tail.
import { crc32 } from "node:zlib"
const n = 1024
const zig = (v) => ((v << 1) ^ (v >> 31)) >>> 0
const signed = (v) => (v >>> 1) ^ -(v & 1)
const size = (v) => 32 - Math.clz32(v)

class Stream {
  bit = 0
  state = new Int32Array(64).fill(-1)
  constructor(bytes) {
    this.read = !!bytes
    this.bytes = bytes || new Uint8Array(65540)
    this.view = new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.length)
  }
  raw(value, k) {
    if (k > 24) {
      const low = this.raw(value & 65535, 16)
      return low + 65536 * this.raw(value >>> 16, k - 16)
    }
    const i = this.bit >>> 3
    const r = this.bit & 7
    const word = this.view.getUint32(i, true)
    this.bit += k
    if (this.read) return (word >>> r) & ((1 << k) - 1)
    this.view.setUint32(i, word | (value << r), true)
    return value
  }
  rice(value, k) {
    let count = 0
    if (this.read) {
      const word = this.view.getUint32(this.bit >>> 3, true) >>> (this.bit & 7)
      count = word ? 31 - Math.clz32(word & -word) : 0
      if (count < 3 && word && count + 1 + k <= 25) {
        this.bit += count + 1 + k
        return (count << k) | ((word >>> (count + 1)) & ((1 << k) - 1))
      }
      if (!word) {
        while (!this.raw(0, 1)) if (++count > 32) throw Error("Bad unary prefix")
      } else this.bit += count + 1
      const q = count < 3 ? count : 1 + (1 << (count - 2)) + this.raw(0, count - 2)
      return ((q << k) + this.raw(0, k)) >>> 0
    }
    const q = value >>> k
    count = q < 3 ? q : size(q - 1) + 1
    if (count >= 23) {
      this.bit += count
      this.raw(1, 1)
    } else this.raw(1 << count, count + 1)
    if (count >= 3) this.raw(q - 1 - 2 ** (count - 2), count - 2)
    this.raw(value & ((1 << k) - 1), k)
    return value
  }
  code(ctx, val, k = 0) {
    const prev = this.state[ctx] === -1 ? k * 8 : this.state[ctx]
    const value = this.rice(val, Math.min(22, Math.max(0, (prev - 1) >> 3)))
    this.state[ctx] = prev - (prev >> 3) + size(value)
    return value
  }
}

function dictionary(io, values, k, ctx) {
  const dict = io.read ? [] : Array.from(new Set(values)).sort((a, b) => a - b)
  const length = io.raw(dict.length - 1, 10) + 1
  let last = -1
  for (let i = 0; i < length; i++) {
    const v = io.code(ctx, dict[i] - last - 1, k)
    dict[i] = last = last + 1 + v
  }
  return dict
}

// Run lengths with a move-to-front dictionary favor repeated locality,
// postcode and street IDs without assuming they are consecutive.
function categories(io, values, k = 12) {
  const dict = dictionary(io, values, k, 0)
  io.state[0] = -1
  if (dict.length === 1) {
    if (io.read) values.fill(dict[0])
    return
  }
  io.state[1] = io.state[2] = -1
  for (let i = 0; i < n;) {
    const hasPrev = +(i > 0)
    const place = io.code(1, io.read ? 0 : dict.indexOf(values[i]) - hasPrev, 1) + hasPrev
    const val = dict[place]
    for (let j = place; j > 0; j--) dict[j] = dict[j - 1]
    dict[0] = val
    let end = i + 1
    if (!io.read) while (end < n && values[end] === val) end++
    end = i + 1 + io.code(2, end - i - 1, 3)
    if (io.read) values.fill(val, i, end)
    i = end
  }
}

// Within a street, numeric order usually alternates sides. Predict from
// the last pair, limiting extrapolation at bends and street boundaries.
function coordinate(io, col, street, ctx) {
  let run = 0
  const initial = io.raw(col[0] >>> 0, 32)
  if (io.read) col[0] = initial
  for (let i = 1; i < n; i++) {
    run = street[i] === street[i - 1] ? run + 1 : 0
    let pred = col[i - 1]
    if (run >= 2) {
      pred = (pred + col[i - 2]) >> 1
      if (run > 2) pred += Math.max(-16, Math.min(16, pred - col[i - 3]))
    }
    const residual = io.code(ctx + Math.min(2, run), zig(col[i] - pred), run ? 4 : 9)
    if (io.read) col[i] = pred + signed(residual)
  }
}

// The source sorts by cell, street, city and house number. Predict
// consecutive labels (+1), one side (+2) and repeated units (+0).
function houses(io, x, y, street, city, house, cell) {
  const dict = dictionary(io, house, 2, 14)
  if (dict.length === 1) {
    if (io.read) house.fill(dict[0])
    return
  }
  const ids = io.read ? null : new Map(dict.map((v, i) => [v, i]))
  let prev = 0,
    state = 1
  for (let i = 0; i < n; i++) {
    const id = io.read ? 0 : ids.get(house[i])
    if (
      !i ||
      street[i] !== street[i - 1] ||
      city[i] !== city[i - 1] ||
      Math.floor(x[i] / cell) !== Math.floor(x[i - 1] / cell) ||
      Math.floor(y[i] / cell) !== Math.floor(y[i - 1] / cell)
    ) {
      prev = io.code(15, id, size(dict.length) - 1)
      state = 1
    } else {
      let d = id - prev
      if (d < 0) d = dict.length + id
      const prior = state === 3 ? 1 : state
      const g = io.code(16 + state, d === prior ? 0 : d < prior ? d + 1 : d, 1)
      d = g === 0 ? prior : g <= prior ? g - 1 : g
      prev = d >= dict.length ? d - dict.length : prev + d
      state = Math.min(3, d)
    }
    if (io.read) house[i] = dict[prev]
  }
}

function transfer(io, [x, y, street, house, city, postcode, flags], cell) {
  categories(io, street)
  coordinate(io, x, street, 4)
  coordinate(io, y, street, 8)
  categories(io, city)
  houses(io, x, y, street, city, house, cell)
  categories(io, postcode)
  const tags = new Int32Array(n)
  if (!io.read) for (let i = 0; i < n; i++) tags[i] = (flags[i] & 3) | (flags[i] > 3 ? 4 : 0)
  categories(io, tags, 0)
  for (let i = 0; i < n; i++) {
    const tag = tags[i]
    let residual = 0
    if (tag >= 4) {
      if (i && x[i] === x[i - 1] && y[i] === y[i - 1] && io.raw(+(flags[i] === flags[i - 1]), 1)) {
        if (io.read) flags[i] = flags[i - 1]
        continue
      }
      residual = io.raw((flags[i] >>> 2) - 1, 14) + 1
    }
    if (io.read) flags[i] = residual * 4 + (tag & 3)
  }
}

export function pack(pages, cell = 400) {
  const writer = new Stream()
  transfer(writer, pages, cell)
  const end = Math.ceil(writer.bit / 8)
  writer.view.setUint32(end, crc32(writer.bytes.subarray(0, end)), true)
  return writer.bytes.slice(0, end + 4)
}
export function unpack(buf, cell = 400) {
  const reader = new Stream(buf)
  const end = buf.length - 4
  if (reader.view.getUint32(end, true) !== crc32(buf.subarray(0, end))) throw Error("Corrupt point page")
  const cols = Array.from({ length: 7 }, () => new Int32Array(n))
  transfer(reader, cols, cell)
  if (Math.ceil(reader.bit / 8) !== end) throw Error("Wrong point page size")
  return cols
}

function houseRuns(io, h) {
  let number = io.raw(h[0], 32)
  for (let i = 0; i < n;) {
    if (i) number += signed(io.code(0, zig(h[i] - number), 1))
    let end = i + 1
    if (!io.read) while (end < n && h[end] === number) end++
    end = i + 1 + io.code(1, end - i - 1, 9)
    if (io.read) h.fill(number, i, end)
    i = end
  }
}

// Local indexes become global ordinals in the concatenated street tables.
// Deltas wrap when the house changes or a page contains distinct city hints.
function postings(io, h, u, total) {
  houseRuns(io, h)
  let prev = 0
  for (let base = 0; base < n; base += 64) {
    let bits = 0
    if (!io.read) {
      for (let i = base; i < base + 64; i++) {
        const current = u[i]
        const d = current - prev
        u[i] = d < 0 ? d + total : d
        bits += size(u[i])
        prev = current
      }
    }
    const k = io.raw(Math.min(22, bits >> 6), 5)
    for (let i = base; i < base + 64; i++) {
      const d = io.rice(u[i], k)
      if (io.read) {
        prev += d
        if (prev >= total) prev -= total
        u[i] = prev
      }
    }
  }
}

export function packRefs([h, s, local], starts) {
  const writer = new Stream()
  const u = new Uint32Array(n)
  for (let i = 0; i < n; i++) u[i] = starts[s[i]] + local[i]
  postings(writer, h, u, starts.at(-1))
  const end = Math.ceil(writer.bit / 8)
  writer.view.setUint32(end, crc32(writer.bytes.subarray(0, end)), true)
  return writer.bytes.slice(0, end + 4)
}

export function unpackRefs(bytes, starts) {
  const h = new Int32Array(n),
    u = new Uint32Array(n)
  const reader = new Stream(bytes)
  const end = bytes.length - 4
  if (reader.view.getUint32(end, true) !== crc32(bytes.subarray(0, end))) throw Error("Corrupt postings page")
  postings(reader, h, u, starts.at(-1))
  if (Math.ceil(reader.bit / 8) !== end) throw Error("Wrong postings page size")
  return [h, u]
}

export function streetOf(starts, id) {
  let a = 0,
    b = starts.length - 1
  while (a + 1 < b) {
    const i = (a + b) >>> 1
    if (starts[i] <= id) a = i
    else b = i
  }
  return a
}

export function routeStarts(raw) {
  const starts = new Uint32Array(raw.length / 4 + 1)
  for (let i = 0; i + 1 < starts.length; i++) starts[i + 1] = starts[i] + raw.readUInt32LE(4 * i)
  return starts
}
