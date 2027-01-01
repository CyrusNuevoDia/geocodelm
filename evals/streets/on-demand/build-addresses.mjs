import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { zstdDecompressSync } from "node:zlib"
import { openAtlas } from "../../../datasets/v5/reader/street.mjs"
import { hash } from "./keys.mjs"

const dir = "datasets/v1/houses/photon-261220-e7-atlas"
const { points } = openAtlas(dir)
const output = "datasets/v5/build"
const bounds = JSON.parse(readFileSync(output + "/bounds.json"))
function dictionary(name, convert) {
  const index = readFileSync(dir + "/" + name + ".idx")
  const data = readFileSync(dir + "/" + name + ".bin")
  const keys = []
  for (let i = 8; i < index.length - 16; i += 16) {
    const bytes = data.subarray(index.readUInt32LE(i), index.readUInt32LE(i + 16))
    for (const key of JSON.parse(zstdDecompressSync(bytes))) keys.push(convert(key))
  }
  return Uint32Array.from(keys)
}

function collectRoutes() {
  const cities = dictionary("city", key => hash(key, 377))
  const streets = dictionary("street", key => hash(key))
  const heads = dictionary("street", key => hash(key.split(" ", 1)[0]))
  const numbers = dictionary("number", key => hash(key))
  const rows = Buffer.alloc(600000000)
  let cursor = 0
  for (let tile = 0; tile < bounds.length - 1; tile++) {
    const seen = new Map()
    for (let page = tile * 2; page < Math.min(points.length, tile * 2 + 2); page++) {
      const [, , street, number, city] = points.get(page)
      for (let i = 0; i < Math.min(1024, points.count - page * 1024); i++) {
        const s = street[i], c = city[i]
        if (!s || !c) continue
        const id = c * streets.length + s
        let offset = seen.get(id)
        if (offset === undefined) {
          offset = cursor
          seen.set(id, offset)
          const seed = cities[c]
          rows.writeUInt32LE((heads[s] ^ seed) >>> 0, offset)
          rows.writeUInt32LE((streets[s] ^ seed) >>> 0, offset + 4)
          rows.writeUInt32LE(tile, offset + 8)
          cursor += 20
        }
        const bit = numbers[number[i]] & 63
        rows[offset + 12 + (bit >>> 3)] |= 1 << (bit & 7)
      }
    }
  }
  return rows.subarray(0, cursor)
}

function write(name, bytes) {
  const digest = createHash("sha256").update(bytes).digest("hex")
  const path = output + "/" + name + "-" + digest.slice(0, 16) + ".bin"
  writeFileSync(path, bytes)
  console.log(digest, bytes.length, path)
}

// Include the preceding tile and the following offset in every latitude band.
const stride = 4096
const bands = Buffer.alloc(Math.ceil(36001 / 4) * stride)
let lo = 0
for (let i = 0; i < bands.length; i += stride) {
  const start = Math.max(0, lo - 1)
  const end = (i / stride + 1) * 4 * 72001
  while (lo < bounds.length - 1 && bounds[lo][0] < end) lo++
  if (8 + (lo - start + 1) * 8 > stride) throw Error("Latitude band overflow")
  bands.writeUInt32LE(start, i)
  bands.writeUInt32LE(lo - start, i + 4)
  for (let j = start; j <= lo; j++) {
    bands.writeUInt32LE(bounds[j][0], i + 8 + 8 * (j - start))
    bands.writeUInt32LE(bounds[j][1], i + 12 + 8 * (j - start))
  }
}
write("bands", bands)

const rows = collectRoutes()
const buckets = Array.from({ length: 32768 }, () => [])
for (let i = 0; i < rows.length; i += 20) buckets[rows.readUInt32LE(i) & 32767].push(i)
const size = 10240
const width = 21
const perPage = Math.floor((size - 4) / width)
const key = i => rows.readUInt32LE(i + 4)
function put(page, at, i) {
  const tile = rows.readUInt32LE(i + 8)
  page.writeUInt32LE(key(i), at)
  page.writeUIntLE(tile, at + 4, 3)
  page.writeUInt32LE(bounds[tile][1], at + 7)
  page.writeUInt16LE(bounds[tile + 1][1] - bounds[tile][1], at + 11)
  rows.copy(page, at + 13, i + 12, i + 20)
}

// A normal bucket takes one GET. For a popular street prefix, the head
// page also locates additional sorted ranges by the complete street hash.
for (let part = 0; part < 2; part++) {
  const head = Buffer.alloc(size * 16384)
  const extra = []
  let offset = head.length
  for (let b = 0; b < 16384; b++) {
    const sorted = buckets[b + part * 16384].sort((a, b) => key(a) - key(b))
    const start = b * size
    const max = Math.floor((size - 4 - Math.ceil(sorted.length / perPage) * 10) / width)
    const n = sorted.length <= perPage ? sorted.length : max
    head.writeUInt16LE(n, start)
    head.writeUInt16LE(Math.ceil((sorted.length - n) / perPage), start + 2)
    for (let j = 0; j < n; j++) put(head, start + 4 + j * width, sorted[j])
    let at = start + 4 + n * width
    for (let j = n; j < sorted.length; j += perPage) {
      const count = Math.min(perPage, sorted.length - j)
      const page = Buffer.alloc(count * width)
      head.writeUInt32LE(key(sorted[j]), at)
      head.writeUInt32LE(offset, at + 4)
      head.writeUInt16LE(page.length, at + 8)
      at += 10
      for (let k = 0; k < count; k++) put(page, k * width, sorted[j + k])
      extra.push(page)
      offset += page.length
    }
    if (at > start + size) throw Error("Overflow index too large")
  }
  write("routes" + part, Buffer.concat([head, ...extra]))
}
