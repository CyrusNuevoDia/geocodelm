import { spatial } from "./search.mjs"
import { walkCoarse } from "./coarse.mjs"
// Reversible structure: starts = [0, endOfFirstStreet, ..., n]. The only loss is a
// bounded spatial quantization. Keep numbers aligned with the chosen row order.
// Input can use leading integer of house label or zero when no digits are available.
const degree = 111700 // conservative upper metric scale for a degree on WGS84

function nearest(x, y, q) {
  // Prefer a zero cross-track residual whenever it is within tolerance.
  if (3 * x * x + 2.25 * y * y <= 1) {
    q[0] = q[1] = 0
    return
  }
  if (3 * (x - Math.round(x)) ** 2 + 2.25 * y * y <= 1) {
    q[0] = Math.round(x)
    q[1] = 0
    return
  }
  const j = Math.floor(y),
    shift = (j & 1) * 0.5
  const a = Math.round(x - shift),
    b = Math.round(x - (0.5 - shift))
  const next = (x - a - shift) ** 2 + 0.75 * (y - j) ** 2 > (x - b - (0.5 - shift)) ** 2 + 0.75 * (y - j - 1) ** 2
  q[0] = next ? b : a
  q[1] = next ? j + 1 : j
}

function schedule(starts, numbers, east, lon, lat, encode, visit, precision) {
  const q = [0, 0]
  let x = 0,
    y = 0
  for (let j = 0; j + 1 < starts.length; j++) {
    let vx = 0,
      vy = 0,
      run = 0,
      n = 0
    for (let i = starts[j]; i < starts[j + 1]; i++) {
      const m = numbers[i],
        gap = Math.abs(m - n)
      if ((m ^ n) & 1) run = 0
      // Align the quantizer to the street tangent. Limit sharp turns and large
      // spacing jumps so one misplaced house won't spoil the next block.
      // Hundreds of co-located units can decay the tangent into subnormals.
      // Normalizing its squared length there silently destroys the error bound.
      const squared = vx * vx + vy * vy
      const speed = run >= 2 && squared > 1e-12 ? Math.sqrt(squared) : 0
      const c = speed ? vx / speed : 1,
        s = speed ? vy / speed : 0
      const lead = speed
        ? Math.min(
            speed * 4,
            gap > 10 ? Math.max(speed * 0.5, gap) : speed * (gap ? 0.5 * Math.sqrt(gap / 2) : 0.5),
          )
        : 0
      const u = lon[i] * east - x,
        v = lat[i] * degree - y
      const radius = precision(i, c * u + s * v - lead, c * v - s * u, q)
      if (radius === 0) {
        const ux = Math.round((x / east) * 1e6),
          uy = Math.round((y / degree) * 1e6)
        if (encode) {
          q[0] = Math.round(lon[i] * 1e6) - ux
          q[1] = Math.round(lat[i] * 1e6) - uy
        }
        visit(q, i === starts[j], run, gap, true)
        const a = (ux + q[0]) / 1e6,
          b = (uy + q[1]) / 1e6
        const dx = a * east - x,
          dy = b * degree - y
        x = a * east
        y = b * degree
        if (!encode) {
          lon[i] = a
          lat[i] = b
        }
        vx = dx
        vy = dy
        n = m
        run++
        continue
      }
      const stepX = Math.sqrt(3) * radius,
        stepY = 1.5 * radius
      visit(q, i === starts[j], run, gap)
      const a = stepX * (q[0] + 0.5 * (q[1] & 1)) + lead,
        b = stepY * q[1]
      const dx = a * c - b * s,
        dy = a * s + b * c
      x += dx
      y += dy
      if (!encode) {
        lon[i] = x / east
        lat[i] = y / degree
      }

      if (run === 1) {
        vx = dx
        vy = dy
      } else if (run >= 2) {
        const dist = Math.sqrt(dx * dx + dy * dy)
        const w = speed && dist ? Math.min(1, (2 * speed) / dist) : 1
        vx = 0.65 * vx + 0.35 * dx * w
        vy = 0.65 * vy + 0.35 * dy * w
      }
      n = m
      run++
    }
  }
}

function putHeader(bytes, radius, lat) {
  let min = 90
  for (let i = 0; i < lat.length; i++) min = Math.min(min, Math.abs(lat[i]))
  if (radius !== 0 && !(radius >= 0.1 && radius < 1000)) throw Error("Invalid quantization radius")
  const east = degree * Math.cos((Math.max(0, min - 0.01) * Math.PI) / 180)
  const header = new DataView(bytes.buffer, bytes.byteOffset, 16)
  header.setFloat64(0, radius, true)
  header.setFloat64(8, east, true)
  return east
}

// 30-bit binary arithmetic coder with independent, adaptive Bernoulli
// counts. Mantissas and signs have separate contexts for each magnitude.
const MAX = 0x40000000,
  H = MAX / 2,
  Q = H / 2,
  TH = H + Q
export class Coder {
  lo = 0
  hi = MAX - 1
  v = 0
  pend = 0
  bits = 0
  p = 0
  // Contexts 0–202 use 96 counters each. Two entries per Bernoulli bit.
  probs = new Uint16Array(40960)
  constructor(src) {
    this.src = src
    this.out = new Uint8Array(1024)
    this.dec = !!src
    if (src) for (let i = 0; i < 30; i++) this.v = this.v * 2 + this.read()
  }
  read() {
    const pos = this.p++
    if (pos >= this.src.length * 8 + 32) throw Error("Truncated arithmetic stream")
    return (this.src[Math.floor(pos / 8)] >>> (7 - (pos & 7))) & 1
  }
  emit(bit) {
    this.bits = (this.bits << 1) | bit
    if ((++this.p & 7) === 0) {
      const i = this.p / 8 - 1
      if (i === this.out.length) {
        const b = new Uint8Array(i * 2)
        b.set(this.out)
        this.out = b
      }
      this.out[i] = this.bits
    }
  }
  emitReal(b) {
    this.emit(b)
    while (this.pend) {
      this.emit(1 - b)
      this.pend--
    }
  }
  code(index, bit) {
    const probs = this.probs
    const base = index << 1
    if (base + 1 >= probs.length) throw Error("Invalid arithmetic context")
    const a = probs[base] + 1,
      b = probs[base + 1] + 1
    const mid = this.lo + Math.floor(((this.hi - this.lo + 1) * a) / (a + b))
    if (this.dec) bit = +(this.v >= mid)
    if (bit) this.lo = mid
    else this.hi = mid - 1
    probs[base + bit] += 2
    if (a + b >= 8190) {
      probs[base] >>= 1
      probs[base + 1] >>= 1
    }
    while (true) {
      let shift
      if (this.hi < H) {
        if (!this.dec) this.emitReal(0)
        shift = 0
      } else if (this.lo >= H) {
        if (!this.dec) this.emitReal(1)
        shift = H
      } else if (this.lo >= Q && this.hi < TH) {
        if (!this.dec) this.pend++
        shift = Q
      } else break
      this.lo = (this.lo - shift) * 2
      this.hi = (this.hi - shift) * 2 + 1
      if (this.dec) this.v = (this.v - shift) * 2 + this.read()
    }
    return bit
  }
  int(ctx, value) {
    const base = ctx * 96
    const u = Math.abs(value)
    const k = 32 - Math.clz32(u)
    let n = 0
    while (this.code(base + n, +(n < k))) {
      if (++n > 30) throw Error("invalid code")
    }
    if (!n) return 0
    const neg = this.code(base + 32 + Math.min(n, 8), +(value < 0))
    let v = 1
    for (let j = 1; j < n; j++)
      v = (v << 1) + this.code(base + 44 + Math.min(n, 7) * 6 + Math.min(j - 1, 5), (u >>> (n - j - 1)) & 1)
    return neg ? -v : v
  }
  done() {
    this.pend++
    this.emitReal(+(this.lo >= Q))
    while (this.p & 7) this.emit(0)
    return this.out.subarray(0, this.p / 8)
  }
}
const lg = (v) => 32 - Math.clz32(Math.abs(v))

function walk(data, radius, coder, bytes) {
  const { starts, numbers, lon, lat } = data
  const view = new DataView(bytes.buffer, bytes.byteOffset, 16)
  const east = coder.dec ? view.getFloat64(8, true) : putHeader(bytes, radius, lat)
  if (radius >= 20) return walkCoarse(data, east, degree, radius, coder)
  // Sign and mantissa bits are close to uniform, especially in sparse contexts.
  for (let k = 0; k < 203; k++) coder.probs.fill(10, 192 * k + 64, 192 * (k + 1))
  let last = 0
  function visit(q, first, run, gap, raw) {
    if (raw) {
      // Adjacent protected coordinates often form a tight cluster.
      const group = first ? 0 : !run ? 1 : gap === 0 ? 2 : gap === 2 ? 3 : 4
      const g = group + (last === -1 ? 5 : 0)
      q[0] = coder.int(29 + g, q[0])
      q[1] = coder.int(143 + g * 6 + Math.min(5, lg(q[0]) >> 1), q[1])
      last = -1
      return
    }
    let cat = first ? 0 : !run ? 1 : run === 1 ? 2 : 3
    if (cat === 3) cat = gap === 0 ? 3 : gap === 2 ? 4 : gap <= 6 ? 5 : gap <= 20 ? 6 : 7
    if (cat > 2) cat = 3 + (cat - 3) * 3 + Math.min(2, last >>> 1)
    if (cat === 2) cat = 20 + Math.min(5, lg(gap))
    const x = (q[0] = coder.int(cat, q[0]))
    const y = (q[1] = coder.int(39 + cat * 4 + Math.min(3, lg(x) >> 1), q[1]))
    last = Math.max(lg(x), lg(y))
  }
  const protect = radius > 0 && radius <= 2
  const grid = coder.dec || !protect ? null : spatial(data)
  let prior = 0
  function precision(i, along, across, q) {
    if (!protect) {
      if (!coder.dec && radius) nearest(along / (Math.sqrt(3) * radius), across / (1.5 * radius), q)
      return radius
    }
    let separation = Infinity
    if (grid)
      grid.scan(lon[i], lat[i], radius * 2.05, (j, d2) => {
        if (i !== j && d2 < separation) separation = d2
      })
    const same = numbers[i] === numbers[i - 1]
    const next = numbers[i] === numbers[i + 1]
    const context =
      prior * 16 + (same ? 1 : 0) + (next ? 2 : 0) + (data.source[i] === 1 ? 4 : 0) + (data.suffix[i] ? 8 : 0)
    prior = 0
    // A point must stay strictly inside its half of every original pair.
    // Co-located labels always fall through to original microdegrees.
    for (let step = radius; step >= Math.min(0.25, radius); step *= 0.5) {
      let reduce = false
      if (grid) {
        const sx = Math.sqrt(3) * step,
          sy = 1.5 * step
        nearest(along / sx, across / sy, q)
        const dx = sx * (q[0] + 0.5 * (q[1] & 1)) - along,
          dy = sy * q[1] - across
        reduce = (dx * dx + dy * dy) * 2.05 ** 2 >= separation
      }
      if (!coder.code(20000 + prior * 96 + context, Number(reduce))) return step
      prior++
    }
    return 0
  }
  schedule(starts, numbers, east, lon, lat, !coder.dec, visit, precision)
}
export function encodePositions(data, radius = 2) {
  const bytes = new Uint8Array(16)
  const coder = new Coder()
  walk(data, radius, coder, bytes)
  const stream = coder.done()
  const out = new Uint8Array(16 + stream.length)
  out.set(bytes)
  out.set(stream, 16)
  return out
}
export function decodePositions(raw, labels) {
  const { numbers } = labels
  const radius = new DataView(raw.buffer, raw.byteOffset, 16).getFloat64(0, true)
  const lon = new Float64Array(numbers.length),
    lat = new Float64Array(numbers.length)
  const coder = new Coder(raw.subarray(16))
  walk({ ...labels, lon, lat }, radius, coder, raw)
  return { lon, lat }
}
