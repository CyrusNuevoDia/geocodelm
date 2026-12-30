import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { brotliCompressSync } from "node:zlib"
import { pathToFileURL } from "node:url"
import { openPostal } from "./postal.js"

const folder = new URL("../../../countries/dist/", import.meta.url)

function values(bytes, signed = true) {
  const nums = []
  let n = 0, scale = 1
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
  return nums.map((n) => sum += n)
}

function coordinates(stream) {
  const out = []
  for (let i = 0, at = 0; i < stream.length;) {
    let z = stream[i++]
    if (z === 255) z = stream[i++] | stream[i++] << 8
    out.push(at += (z >>> 1) ^ -(z & 1))
  }
  return out
}

function* records() {
  for (const file of readdirSync(folder).sort()) {
    // The 10-digit Emirates location identifiers alone cost 462 KB compressed.
    if (!/^[A-Z]{2}\.bin$/.test(file) || file === "AE.bin") continue
    const b = readFileSync(new URL(file, folder))
    const asia = b.toString("ascii", 0, 4) === "ASIA"
    const start = asia ? 8 : 4
    let p = start + b.readUInt32LE(start - 4)
    const h = JSON.parse(b.toString("utf8", start, p))
    if (!h.codes) continue
    const s = (h.sections ?? h.sizes).map((size) => b.subarray(p, p += size))
    const { country, digits } = h
    if (asia) {
      // Asian postcodes point at areas. Parent deltas restart at each level.
      const parent = values(s[6]), y = values(s[8]), x = values(s[9])
      for (let i = 1, prev = 0; i < h.areas; i++) {
        if (h.levels.includes(i)) prev = 0
        parent[i - 1] = prev += parent[i - 1]
      }
      const codes = cumulative(values(s[14])), ids = cumulative(values(s[15]))
      for (let i = 0; i < h.codes; i++) {
        let lat = 0, lng = 0
        for (let id = ids[i];; id = parent[id - 1]) {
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
      : s[15].toString("ascii").toUpperCase().split("\n").map((t) =>
        prev = prev.slice(0, t.charCodeAt(0) - 32) + t.slice(1)
      )
    const y = coordinates(s[16]), x = coordinates(s[17])
    for (let i = 0; i < h.codes; i++) {
      const code = codes[i].replace(/^(\d{5})[A-Z].*$/, "$1")
      yield { country, code, lat: h.lat + y[i] * .01, lng: (h.lng + x[i] * h.step + 540) % 360 - 180 }
    }
  }
}

export function postalExamples() {
  return [...records()]
}

function variable(bytes, n) {
  while (n >= 128) {
    bytes.push((n & 127) | 128)
    n >>>= 7
  }
  bytes.push(n)
}

function center(rows) {
  // Use coordinate medians to suppress remote outliers in a postal district.
  const mid = rows.length >> 1
  const median = (key) => {
    const a = rows.map((row) => row[key]).sort((a, b) => a - b)
    return (a[mid] + a[(a.length - 1) >> 1]) / 2
  }
  return [median("lat"), median("lng")]
}

const precision = 12
// Longer prefixes preserve locality where a three-digit district spans many towns.
const widths = { US: 5, AU: 4, IN: 4, CN: 4, BR: 4, SG: 2, RU: 4, ES: 4, IT: 4, FR: 4, CO: 4 }
const included = new Set(
  "AR AT AU BE BR CA CH CL CN CO CZ DE DK ES FI FR GB HU ID IE IN IT JP KR MX MY NL NO NZ PH PL PT RO RU SE SG TH TR UA US ZA"
    .split(" "),
)

export function buildPostal() {
  const groups = new Map()
  for (const row of records()) {
    if (!included.has(row.country)) continue
    const digits = /^\d+$/.test(row.code) ? row.code.length : 0
    const prefix = digits ? Math.min(widths[row.country] || 3, digits) : 0
    const key = row.country + digits
    if (!groups.has(key)) groups.set(key, { country: row.country, digits, prefix, rows: [] })
    groups.get(key).rows.push(row)
  }
  const header = [], data = []
  for (const { country, digits, prefix, rows } of groups.values()) {
    const keys = [], y = [], x = []
    const codes = Map.groupBy(rows, (r) => digits ? +r.code.slice(0, prefix) : r.code)
    let prev = 0, lat = 0, lng = 0
    for (const [code, group] of codes) {
      if (!digits) {
        for (const c of code) keys.push(c.charCodeAt(0))
        keys.push(10)
      } else if (country !== "US") {
        // The ZIP bitmap already enumerates the U.S. keys in order.
        if (code < prev || code > 32767) throw Error("invalid prefix " + country)
        variable(keys, code - prev)
      }
      const [a, b] = center(group).map((x) => Math.round(x * precision))
      const dy = a - lat, dx = b - lng
      variable(y, (dy << 1) ^ (dy >> 31))
      variable(x, (dx << 1) ^ (dx >> 31))
      lat = a
      lng = b
      prev = code
    }
    header.push([country, digits, prefix, codes.size, keys.length])
    data.push(Buffer.from(keys), Buffer.from(y), Buffer.from(x))
    if (country === "US") {
      const zip = Buffer.alloc(12500)
      for (const r of rows) zip[r.code >> 3] |= 1 << (r.code & 7)
      data.push(zip)
    }
  }
  return Buffer.concat([Buffer.from(JSON.stringify([precision, header]) + "\n"), ...data])
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const bytes = buildPostal()
  const postal = openPostal(bytes)
  for (
    const [q, cc] of [["SW1A 1AA", "GB"], ["H2X 1Y4", "CA"], ["02139", "US"], ["75001", "FR"], ["10115", "DE"], [
      "100-0001",
      "JP",
    ]]
  ) {
    const hit = postal(q).find((x) => x.country === cc)
    if (!hit || !Number.isFinite(hit.lat + hit.lng)) throw Error(q)
  }
  writeFileSync("postal.bin", bytes)
  console.log({ raw: bytes.length, brotli: brotliCompressSync(bytes).length })
}
