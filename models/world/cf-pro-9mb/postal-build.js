import { readFileSync, readdirSync } from "node:fs"

const folder = new URL("../../../countries/dist/", import.meta.url)

function values(bytes, signed = true) {
  const nums = []
  let n = 0,
    scale = 1
  for (const b of bytes) {
    n += (b & 127) * scale
    if (b >= 128) {
      scale *= 128
      continue
    }
    nums.push(signed ? (n >>> 1) ^ -(n & 1) : n)
    n = 0
    scale = 1
  }
  return nums
}

function cumulative(nums) {
  let sum = 0
  return nums.map((n) => (sum += n))
}

function coordinates(stream) {
  const out = []
  for (let i = 0, at = 0; i < stream.length; ) {
    let z = stream[i++]
    if (z === 255) z = stream[i++] | (stream[i++] << 8)
    out.push((at += (z >>> 1) ^ -(z & 1)))
  }
  return out
}

function* records() {
  for (const file of readdirSync(folder).sort()) {
    if (!/^[A-Z]{2}\.bin$/.test(file)) continue
    const b = readFileSync(new URL(file, folder))
    const asia = b.toString("ascii", 0, 4) === "ASIA"
    const start = asia ? 8 : 4
    let p = start + b.readUInt32LE(start - 4)
    const h = JSON.parse(b.toString("utf8", start, p))
    if (!h.codes) continue
    const s = (h.sections ?? h.sizes).map((size) => b.subarray(p, (p += size)))
    const { country, digits } = h
    if (asia) {
      // Asian postcodes point at areas. Parent deltas restart at each level.
      const parent = values(s[6]),
        y = values(s[8]),
        x = values(s[9])
      for (let i = 1, prev = 0; i < h.areas; i++) {
        if (h.levels.includes(i)) prev = 0
        parent[i - 1] = prev += parent[i - 1]
      }
      const codes = cumulative(values(s[14])),
        ids = cumulative(values(s[15]))
      for (let i = 0; i < h.codes; i++) {
        let lat = 0,
          lng = 0
        for (let id = ids[i]; ; id = parent[id - 1]) {
          lat += y[id]
          lng += x[id]
          if (!id) break
        }
        yield { country, code: String(codes[i]).padStart(digits, "0"), lat: lat / 100, lng: lng / 100 }
      }
      continue
    }
    let prev = ""
    const codes = digits
      ? cumulative(values(s[15], false)).map((n) => String(n).padStart(digits, "0"))
      : s[15]
          .toString("ascii")
          .toUpperCase()
          .split("\n")
          .map((t) => (prev = prev.slice(0, t.charCodeAt(0) - 32) + t.slice(1)))
    const y = coordinates(s[16]),
      x = coordinates(s[17])
    for (let i = 0; i < h.codes; i++) {
      const code = codes[i].replace(/^(\d{5})[A-Z].*$/, "$1")
      yield { country, code, lat: h.lat + y[i] * 0.01, lng: ((h.lng + x[i] * h.step + 540) % 360) - 180 }
    }
  }
}

export function postalExamples() {
  return [...records()]
}

function delta(bytes, n) {
  const z = (n << 1) ^ (n >> 31)
  if (z < 255) bytes.push(z)
  else bytes.push(255, z & 255, z >>> 8)
}

// A Makani number gives two five-digit grid coordinates. Group by the
// leading two digits of each axis, roughly a kilometre at source precision.
// A few outlying IDs wrap around the grid, so use medians rather than means.
function makaniCells(rows, exceptions) {
  const cells = Map.groupBy(rows, ({ code }) => code.slice(0, 2) + code.slice(5, 7))
  const median = (group, key) => group.sort((a, b) => a[key] - b[key])[group.length >> 1][key]
  return [...cells.keys()].sort().map((code) => {
    const group = cells.get(code)
    const lat = median(group, "lat"),
      lng = median(group, "lng")
    for (const p of group) {
      if (Math.abs(p.lat - lat) > 0.5 || Math.abs(p.lng - lng) > 0.5)
        exceptions[p.code] = [Math.round(p.lat * 100), Math.round(p.lng * 100)]
    }
    return { code, lat, lng }
  })
}

export function buildPostal() {
  const groups = new Map()
  for (const row of records()) {
    const digits = /^\d+$/.test(row.code) ? row.code.length : 0
    const key = row.country + digits
    if (!groups.has(key)) groups.set(key, { country: row.country, digits, rows: [] })
    groups.get(key).rows.push(row)
  }
  const header = [],
    data = []
  for (const { country, digits, rows } of groups.values()) {
    const keys = [],
      y = [],
      x = []
    let prev = "",
      lat = 0,
      lng = 0,
      count = 0
    const exceptions = {}
    for (const row of country === "AE" ? makaniCells(rows, exceptions) : rows) {
      const code = row.code
      if (code === prev) continue
      if (digits) {
        let gap = +code - Number(prev)
        if (gap < 0) throw Error("unsorted " + country)
        while (gap >= 128) {
          keys.push((gap & 127) | 128)
          gap >>>= 7
        }
        keys.push(gap)
      } else {
        for (const c of code) keys.push(c.charCodeAt(0))
        keys.push(10)
      }
      // A hundredth of a degree preserves the precision of the source packs.
      const a = Math.round(row.lat * 100),
        b = Math.round(row.lng * 100)
      delta(y, a - lat)
      delta(x, ((b - lng + 54000) % 36000) - 18000)
      lat = a
      lng = b
      prev = code
      count++
    }
    const section = [country, country === "AE" ? 4 : digits, count, keys.length, y.length, x.length]
    if (country === "AE") section.push(exceptions)
    header.push(section)
    data.push(Buffer.from(keys), Buffer.from(y), Buffer.from(x))
  }
  return Buffer.concat([Buffer.from(JSON.stringify(header) + "\n"), ...data])
}
